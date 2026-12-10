-- TRAINING-AUTO-PUBLISH ROLLBACK(한 트랜잭션). 두 함수를 20261204130000 본문으로 되돌린다(승인 단계 다시 생김).
-- 데이터는 그대로 둔다: 지금 공개본(approved)은 계속 홈에 보이고, 다음 입력부터 다시 승인 대기본이 생긴다.
-- 적용한 판(after)이 아니면 멈춘다.
begin;
do $guard$
begin
  if position('저장 즉시 공개(12-11)' in coalesce((select p.prosrc from pg_proc p where p.oid = to_regprocedure('private.training_create_pending(uuid, text, text)')), '')) = 0
     or position('REASON_REQUIRED' in coalesce((select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.training_admin_set_entry(date, text, integer, bigint, text)')), 'REASON_REQUIRED')) > 0 then
    raise exception 'TRAINING-AUTO-PUBLISH ROLLBACK: 적용한 판이 아닙니다(PRECHECK state 확인)';
  end if;
end $guard$;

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
  return v_id;
end $$;
revoke all on function private.training_create_pending(uuid, text, text) from public, anon, authenticated, service_role;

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
  v_approved_seq bigint;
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

  -- 이미 공개된 값을 고치면 사유가 필요하다.
  select s.source_entry_seq into v_approved_seq from private.training_snapshots s where s.status = 'approved';
  if v_cur.seq is not null and v_approved_seq is not null and v_cur.seq <= v_approved_seq and v_reason is null then
    perform private.training_fail('REASON_REQUIRED');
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
commit;
