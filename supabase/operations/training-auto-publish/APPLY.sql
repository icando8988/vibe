-- TRAINING-AUTO-PUBLISH APPLY(한 트랜잭션). 내용은 supabase/migrations/20261211120000_training_auto_publish.sql 그대로.
-- 적용 전 상태(대기본 함수에 표시 없음, 입력 함수에 REASON_REQUIRED 있음)가 아니면 아무것도 바꾸지 않고 멈춘다.
begin;
do $guard$
begin
  if to_regprocedure('private.training_create_pending(uuid, text, text)') is null
     or position('저장 즉시 공개(12-11)' in (select p.prosrc from pg_proc p where p.oid = to_regprocedure('private.training_create_pending(uuid, text, text)'))) > 0
     or position('REASON_REQUIRED' in (select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.training_admin_set_entry(date, text, integer, bigint, text)'))) = 0 then
    raise exception 'TRAINING-AUTO-PUBLISH: 적용 전 상태가 아닙니다(PRECHECK state 확인)';
  end if;
end $guard$;

-- HOME-08 훈련 기록: 승인 단계 없이 저장 즉시 홈 공개 (2026-12-11)
-- 근거: 주인님 결정 2026-12-11 "필요 없는 기능이야", "그냥 홈에 노출하면 그만이니 이걸 뭐하러 수정해",
--       "필요하면 직접 수정하면 될일이고", "바로 홈페이지에 공개해".
--
-- 이 파일이 하는 일(앞 파일 20261204130000은 고치지 않는다, forward only)
--  1) private.training_create_pending: 대기본을 만든 즉시 승인본으로 바꾼다(예전 승인본은 superseded).
--     입력 저장·지우기·시작일 저장·다시 만들기가 모두 이 함수를 거치므로, 저장하면 바로 홈 카드가 바뀐다.
--     표·트리거·공개 함수(training_public_snapshot)·공개 7개 필드는 그대로다(홈 읽기 경로 변경 0).
--     승인자 = 저장한 관리자, 사건 기록 = snapshot_created → snapshot_approved(detail auto=true).
--  2) public.training_admin_set_entry: 공개된 값을 고칠 때 사유를 요구하던 조건(REASON_REQUIRED)을 뺀다.
--     이제 모든 저장값이 곧 공개값이라 고칠 때마다 사유를 묻게 되기 때문이다. 사유 칸은 선택으로 남는다.
--  3) 이 파일 적용 때 기록이 있는데 승인본이 없으면 지금 기록으로 한 번 공개한다(마지막 입력자 이름으로).
-- Strava 기록은 여전히 공개 재료가 아니다(12-09 결정). 이 파일 함수 본문에 strava 글자 없음.
-- 승인·반려·공개 중단 함수는 남겨 두지만 관리자 화면에서는 부르지 않는다.

create or replace function private.training_create_pending(p_actor uuid, p_created_from text, p_reason text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_set private.training_settings;
  v_now timestamptz := now();
  v_agg timestamptz;
  v_today date;
  v_total bigint;
  v_kind text;
  v_meters integer;
  v_seq bigint;
  v_content jsonb;
  v_old uuid;
  v_id uuid;
begin
  select * into v_set from private.training_settings;

  select e.seq, e.entered_at into v_seq, v_agg
    from private.training_manual_entries e order by e.seq desc limit 1;
  if v_seq is null then
    return null;
  end if;
  v_today := (v_agg at time zone 'Asia/Seoul')::date;

  select coalesce(sum(c.meters), 0) into v_total
    from private.training_current_entries() c
   where c.action = 'set' and c.kind = 'distance'
     and (v_set.training_start_date is null or c.kst_date >= v_set.training_start_date);

  select c.kind, c.meters into v_kind, v_meters
    from private.training_current_entries() c
   where c.kst_date = v_today and c.action = 'set';

  for v_old in select s.id from private.training_snapshots s where s.status = 'pending' loop
    update private.training_snapshots
       set status = 'superseded', decided_at = v_now, decided_by = p_actor
     where id = v_old;
    insert into private.training_events (event_type, snapshot_id, actor_id, detail)
    values ('snapshot_superseded', v_old, p_actor, jsonb_build_object('from', 'pending'));
  end loop;

  v_content := private.training_content_json(v_set.training_start_date, v_total, v_today, v_kind, v_meters, v_agg, v_set.active_source);
  insert into private.training_snapshots (
    status, source, training_start_date, total_meters, today_date, today_kind, today_meters,
    aggregated_at, source_entry_seq, content_digest, created_from, created_by)
  values (
    'pending', v_set.active_source, v_set.training_start_date, v_total, v_today, v_kind, v_meters,
    v_agg, v_seq, private.training_digest(v_content), p_created_from, p_actor)
  returning id into v_id;

  insert into private.training_events (event_type, snapshot_id, actor_id, reason, detail)
  values ('snapshot_created', v_id, p_actor, p_reason,
          jsonb_build_object('created_from', p_created_from, 'total_meters', v_total, 'entry_seq', v_seq));

  -- 저장 즉시 공개(12-11): 예전 승인본을 내리고 새 대기본을 바로 승인한다.
  for v_old in select s.id from private.training_snapshots s where s.status = 'approved' loop
    update private.training_snapshots set status = 'superseded', decided_at = v_now, decided_by = p_actor where id = v_old;
    insert into private.training_events (event_type, snapshot_id, actor_id, detail)
    values ('snapshot_superseded', v_old, p_actor, jsonb_build_object('from', 'approved'));
  end loop;
  update private.training_snapshots
     set status = 'approved', approved_at = v_now, approved_by = p_actor, decided_at = v_now, decided_by = p_actor
   where id = v_id;
  insert into private.training_events (event_type, snapshot_id, actor_id, detail)
  values ('snapshot_approved', v_id, p_actor, jsonb_build_object('total_meters', v_total, 'auto', true));
  return v_id;
end $$;
revoke all on function private.training_create_pending(uuid, text, text) from public, anon, authenticated, service_role;

-- 날짜별 기록 넣기·고치기. 앞 파일과 같고 REASON_REQUIRED(공개된 값 고칠 때 사유 필수)만 뺐다.
create or replace function public.training_admin_set_entry(
  p_date date, p_kind text, p_meters integer, p_expected_seq bigint, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_set private.training_settings;
  v_cur record;
  v_reason text := private.training_clean_reason(p_reason);
  v_seq bigint;
  v_snap uuid;
begin
  select * into v_set from private.training_settings for update;

  if not coalesce(v_set.active_source = 'admin_manual', false) then perform private.training_fail('SOURCE_NOT_ACTIVE', '55000'); end if;
  if p_date is null then perform private.training_fail('INVALID_DATE'); end if;
  if not coalesce(p_date <= private.training_kst_today(), false) then perform private.training_fail('FUTURE_DATE'); end if;
  if not coalesce(v_set.training_start_date is null or p_date >= v_set.training_start_date, false) then
    perform private.training_fail('BEFORE_START_DATE');
  end if;
  if not coalesce(p_kind in ('distance', 'rest'), false) then perform private.training_fail('INVALID_SHAPE'); end if;
  if p_kind = 'distance' and not coalesce(p_meters between 1 and 400000, false) then perform private.training_fail('INVALID_METERS'); end if;
  if p_kind = 'rest' and p_meters is not null then perform private.training_fail('INVALID_SHAPE'); end if;

  select c.seq, c.action, c.kind, c.meters into v_cur from private.training_current_entries() c where c.kst_date = p_date;
  if p_expected_seq is distinct from v_cur.seq then perform private.training_fail('ENTRY_CHANGED', '40001'); end if;

  if v_cur.action = 'set' and v_cur.kind = p_kind and v_cur.meters is not distinct from p_meters then
    return jsonb_build_object('changed', false, 'seq', v_cur.seq);
  end if;

  insert into private.training_manual_entries (kst_date, action, kind, meters, replaces_seq, reason, entered_by)
  values (p_date, 'set', p_kind, case when p_kind = 'distance' then p_meters end, v_cur.seq, v_reason, v_actor)
  returning seq into v_seq;

  insert into private.training_events (event_type, entry_seq, actor_id, reason, detail)
  values ('entry_set', v_seq, v_actor, v_reason, jsonb_build_object(
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'from', case when v_cur.action = 'set' then jsonb_build_object('kind', v_cur.kind, 'meters', v_cur.meters) else 'null'::jsonb end,
    'to', jsonb_build_object('kind', p_kind, 'meters', case when p_kind = 'distance' then p_meters end)));

  v_snap := private.training_create_pending(v_actor, 'manual_entry', null);
  return jsonb_build_object('changed', true, 'seq', v_seq, 'pendingId', v_snap);
end $$;
revoke all on function public.training_admin_set_entry(date, text, integer, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.training_admin_set_entry(date, text, integer, bigint, text) to authenticated;

-- 적용 때 한 번(R2, Codex-test msg_5ffcbef57fcb): 옛 방식에서 남은 상태를 저장 즉시 공개 상태로 맞춘다. 끝나면 대기본은 0.
--  - 공개본이 있으면: 공개본은 상태·값 그대로 둔다. 남은 대기본은 지우지 않고 superseded로 이력에 남긴다
--    (결정자 = 그 대기본을 만든 관리자, 사건 snapshot_superseded detail {from: pending, by: auto_publish_migration}).
--  - 공개본이 없고 기록이 있으면: 지금 기록으로 한 번 공개한다(남은 대기본은 create_pending이 superseded로 바꾼다).
--    승인자 = 마지막 입력자. 공개 중단 상태였어도 저장 즉시 공개 원칙에 맞춘다.
--  - 기록이 없으면(대기본도 생길 수 없음) 아무것도 안 한다. 다시 실행해도 바뀌는 것이 없다.
do $$
declare
  v_actor uuid;
  v_p record;
begin
  perform 1 from private.training_settings for update;
  if exists (select 1 from private.training_snapshots s where s.status = 'approved') then
    for v_p in select s.id, s.created_by from private.training_snapshots s where s.status = 'pending' loop
      update private.training_snapshots set status = 'superseded', decided_at = now(), decided_by = v_p.created_by where id = v_p.id;
      insert into private.training_events (event_type, snapshot_id, actor_id, detail)
      values ('snapshot_superseded', v_p.id, v_p.created_by, jsonb_build_object('from', 'pending', 'by', 'auto_publish_migration'));
    end loop;
  else
    select e.entered_by into v_actor from private.training_manual_entries e order by e.seq desc limit 1;
    if v_actor is not null then
      perform private.training_create_pending(v_actor, 'republish', null);
    end if;
  end if;
end $$;

commit;
