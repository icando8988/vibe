-- HOME-08 훈련 기록: 관리자 직접 입력 + 승인 공개 snapshot (B1)
-- 근거: BE-HOME08-ADMIN-MANUAL-CONTRACT-20261202-CC-BACKEND-01(sha256 43355654d60b91d9),
--       주인님 결정 2026-12-02(선택지 2, 권장안 Q1~Q11 전부 승인).
--
-- 이 파일이 하는 일
--  1) private.training_settings: 한 줄. 시작일(null = TBD), 입력원, 버전. 상태를 바꾸는 모든 함수의 잠금 행.
--  2) private.training_manual_entries: 날짜별 기록 이력(추가만). 그날의 현재 값 = 가장 큰 seq 줄.
--  3) private.training_snapshots: 공개 후보와 공개본. approved·pending은 각각 최대 1행.
--  4) private.training_events: 상태 변경 감사(추가만).
--  5) public.training_admin_*: 승인된 관리자(private.is_distribution_admin)만, authenticated 실행.
--  6) public.training_public_snapshot(): anon·authenticated. 승인본 하나의 공개 7개 필드 또는 null.
--
-- r2(2026-12-02, Tester TESTER-HOME08-ADMIN-MANUAL-CONTRACT-REVIEW R1~R9, Master msg_61156237748e)
--  * R1·T5: 대기본의 집계 시각(aggregated_at) = 가장 마지막 기록 입력의 입력 시각(entered_at).
--           새 기록 없이 다시 공개·시작일 저장만 하면 36시간 시계가 다시 시작되지 않는다. 오늘 칸도 그 시각의 KST 날짜 기준.
--           기록이 하나도 없으면 대기본을 만들지 않는다(다시 공개는 NO_ENTRIES).
--  * R5: 공개 중단은 남은 pending도 superseded로 무효화한다. 다시 공개는 중단 뒤에 만든 새 pending 승인으로만.
--  * R6: 공개 함수는 관리자 입력 시각을 내보내지 않는다. updatedAt(밀리초 UTC) 대신
--        updatedOn(KST 날짜)과 stale(읽는 순간 DB가 정확한 시각으로 판정한 36시간 초과 여부)을 준다.
--  * R9: replaces_seq는 같은 날짜의 현재 줄만 가리킬 수 있다(삽입 트리거).
-- Strava 표·수집은 이 파일 범위가 아니다(G1 판정 뒤 별도 forward migration).
-- 기존 SQL은 고치지 않는다(forward only).

-- ---------------------------------------------------------------------
-- 1. 표
-- ---------------------------------------------------------------------
create table private.training_settings (
  singleton            boolean primary key default true check (singleton),
  training_start_date  date,
  active_source        text not null default 'admin_manual' check (active_source in ('admin_manual')),
  version              bigint not null default 1 check (version >= 1),
  updated_at           timestamptz not null default now(),
  updated_by           uuid
);
insert into private.training_settings default values;

create table private.training_manual_entries (
  seq           bigint generated always as identity primary key,
  kst_date      date not null,
  action        text not null check (action in ('set', 'clear')),
  kind          text check (kind in ('distance', 'rest')),
  meters        integer check (meters between 1 and 400000),
  replaces_seq  bigint references private.training_manual_entries (seq),
  reason        text check (reason is null or char_length(reason) between 1 and 500),
  entered_by    uuid not null,
  entered_at    timestamptz not null default now(),
  constraint training_manual_entries_shape check (
    (action = 'set' and kind is not null
       and ((kind is not distinct from 'distance') = (meters is not null)))
    or (action = 'clear' and kind is null and meters is null))
);
create index training_manual_entries_date_idx on private.training_manual_entries (kst_date, seq desc);

create table private.training_snapshots (
  id                  uuid primary key default gen_random_uuid(),
  status              text not null
                      check (status in ('pending', 'approved', 'rejected', 'superseded', 'withdrawn')),
  source              text not null check (source in ('admin_manual')),
  training_start_date date,
  total_meters        bigint not null check (total_meters >= 0),
  today_date          date not null,
  today_kind          text check (today_kind in ('distance', 'rest', 'conflict')),
  today_meters        integer check (today_meters >= 0),
  blocked_reason      text,
  aggregated_at       timestamptz not null,
  source_run_id       uuid,
  source_entry_seq    bigint check (source_entry_seq >= 0),
  content_digest      text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  created_from        text not null check (created_from in ('manual_entry', 'start_date', 'republish')),
  created_by          uuid not null,
  created_at          timestamptz not null default now(),
  approved_at         timestamptz,
  approved_by         uuid,
  decided_at          timestamptz,
  decided_by          uuid,
  constraint training_snapshots_today_meters_kind
    check ((today_kind is not distinct from 'distance') = (today_meters is not null)),
  constraint training_snapshots_conflict_blocked
    check (today_kind is distinct from 'conflict' or blocked_reason is not null),
  constraint training_snapshots_approval_date
    check (approved_at is null
           or (approved_at at time zone 'Asia/Seoul')::date >= (aggregated_at at time zone 'Asia/Seoul')::date),
  constraint training_snapshots_approved_has_time
    check (status <> 'approved' or (approved_at is not null and approved_by is not null)),
  constraint training_snapshots_source_ref
    check ((source = 'admin_manual' and source_entry_seq is not null and source_run_id is null)
           or (source = 'strava' and source_run_id is not null and source_entry_seq is null))
);
create unique index training_snapshots_one_approved on private.training_snapshots ((true)) where status = 'approved';
create unique index training_snapshots_one_pending on private.training_snapshots ((true)) where status = 'pending';

create table private.training_events (
  id           bigint generated always as identity primary key,
  event_type   text not null check (event_type in (
                 'entry_set', 'entry_clear', 'start_date_set', 'snapshot_created',
                 'snapshot_approved', 'snapshot_rejected', 'snapshot_withdrawn', 'snapshot_superseded')),
  snapshot_id  uuid,
  entry_seq    bigint,
  actor_id     uuid not null,
  reason       text check (reason is null or char_length(reason) between 1 and 500),
  detail       jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

alter table private.training_settings enable row level security;
alter table private.training_manual_entries enable row level security;
alter table private.training_snapshots enable row level security;
alter table private.training_events enable row level security;
revoke all on table private.training_settings from public, anon, authenticated, service_role;
revoke all on table private.training_manual_entries from public, anon, authenticated, service_role;
revoke all on table private.training_snapshots from public, anon, authenticated, service_role;
revoke all on table private.training_events from public, anon, authenticated, service_role;
revoke all on sequence private.training_manual_entries_seq_seq from public, anon, authenticated, service_role;
revoke all on sequence private.training_events_id_seq from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. 표 보호 트리거
-- ---------------------------------------------------------------------
create or replace function private.training_append_only_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'TRAINING_APPEND_ONLY: % on %', tg_op, tg_table_name using errcode = 'insufficient_privilege';
end $$;

create trigger training_manual_entries_guard before update or delete on private.training_manual_entries
  for each row execute function private.training_append_only_guard();
create trigger training_manual_entries_no_truncate before truncate on private.training_manual_entries
  for each statement execute function private.training_append_only_guard();
-- R9: 새 줄의 replaces_seq는 같은 날짜의 현재 줄(가장 큰 seq)이어야 한다. 그날 첫 줄이면 null.
create or replace function private.training_entries_replaces_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_cur bigint;
begin
  select max(e.seq) into v_cur from private.training_manual_entries e where e.kst_date = new.kst_date;
  if new.replaces_seq is distinct from v_cur then
    raise exception 'TRAINING_REPLACES_SEQ' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger training_manual_entries_replaces before insert on private.training_manual_entries
  for each row execute function private.training_entries_replaces_guard();
create trigger training_events_guard before update or delete on private.training_events
  for each row execute function private.training_append_only_guard();
create trigger training_events_no_truncate before truncate on private.training_events
  for each statement execute function private.training_append_only_guard();

create or replace function private.training_settings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'DELETE', 'TRUNCATE') then
    raise exception 'TRAINING_SETTINGS_FIXED: %', tg_op using errcode = 'insufficient_privilege';
  end if;
  if new.version is distinct from old.version + 1 then
    raise exception 'TRAINING_SETTINGS_VERSION' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger training_settings_guard before insert or update or delete on private.training_settings
  for each row execute function private.training_settings_guard();
create trigger training_settings_no_truncate before truncate on private.training_settings
  for each statement execute function private.training_settings_guard();

-- snapshot: 내용 열은 넣은 뒤 바꿀 수 없다. 허용 전이는
--   insert → pending(승인·결정 값 없음)
--   pending → approved | rejected | superseded
--   approved → superseded | withdrawn
-- 그 밖의 update, 모든 delete·truncate는 거부한다.
create or replace function private.training_snapshots_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'TRAINING_SNAPSHOT_IMMUTABLE: %', tg_op using errcode = 'insufficient_privilege';
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from 'pending' or new.approved_at is not null or new.approved_by is not null
       or new.decided_at is not null or new.decided_by is not null then
      raise exception 'TRAINING_SNAPSHOT_INSERT_NOT_PENDING' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if (new.id, new.source, new.training_start_date, new.total_meters, new.today_date, new.today_kind,
      new.today_meters, new.blocked_reason, new.aggregated_at, new.source_run_id, new.source_entry_seq,
      new.content_digest, new.created_from, new.created_by, new.created_at)
     is distinct from
     (old.id, old.source, old.training_start_date, old.total_meters, old.today_date, old.today_kind,
      old.today_meters, old.blocked_reason, old.aggregated_at, old.source_run_id, old.source_entry_seq,
      old.content_digest, old.created_from, old.created_by, old.created_at) then
    raise exception 'TRAINING_SNAPSHOT_IMMUTABLE: content' using errcode = 'insufficient_privilege';
  end if;

  if not coalesce(
       (old.status = 'pending' and new.status in ('approved', 'rejected', 'superseded'))
       or (old.status = 'approved' and new.status in ('superseded', 'withdrawn')),
       false) then
    raise exception 'TRAINING_SNAPSHOT_TRANSITION: % -> %', old.status, new.status using errcode = 'insufficient_privilege';
  end if;

  -- 승인 값은 approved로 바뀌는 순간에만 한 번 기록한다. 그 뒤에는 바꿀 수 없다.
  if old.status = 'pending' and new.status = 'approved' then
    if new.approved_at is null or new.approved_by is null then
      raise exception 'TRAINING_SNAPSHOT_APPROVAL_FIELDS' using errcode = 'insufficient_privilege';
    end if;
  elsif new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by then
    raise exception 'TRAINING_SNAPSHOT_APPROVAL_FIELDS' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger training_snapshots_guard before insert or update or delete on private.training_snapshots
  for each row execute function private.training_snapshots_guard();
create trigger training_snapshots_no_truncate before truncate on private.training_snapshots
  for each statement execute function private.training_snapshots_guard();

-- ---------------------------------------------------------------------
-- 3. 내부 helper (실행 권한 없음)
-- ---------------------------------------------------------------------
create or replace function private.training_fail(p_code text, p_errcode text default '22023')
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%', p_code using errcode = p_errcode;
end $$;

create or replace function private.training_assert_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid());
begin
  if not coalesce(v_uid is not null and private.is_distribution_admin(), false) then
    perform private.training_fail('FORBIDDEN', '42501');
  end if;
  return v_uid;
end $$;

create or replace function private.training_kst_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Asia/Seoul')::date $$;

create or replace function private.training_clean_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v is not null and char_length(v) > 500 then
    perform private.training_fail('REASON_TOO_LONG');
  end if;
  return v;
end $$;

-- 승인 대상 내용(5개 필드: trainingStartDate, totalMeters, today, updatedAt, source). approvedAt은 승인 전이라 없다.
-- digest = 이 jsonb를 ::text로 바꾼 UTF-8 바이트의 sha256(jsonb 정규 순서: 키 길이 → 바이트 순, updatedAt은 밀리초 UTC 문자열).
-- 관리자 화면과 digest 전용이다. 공개 함수는 이 값 대신 training_public_json의 7개 필드를 준다(R6).
create or replace function private.training_content_json(
  p_start date, p_total bigint, p_today_date date, p_today_kind text, p_today_meters integer,
  p_aggregated_at timestamptz, p_source text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'trainingStartDate', coalesce(to_char(p_start, 'YYYY-MM-DD'), 'TBD'),
    'totalMeters', p_total,
    'today', case p_today_kind
               when 'distance' then jsonb_build_object('date', to_char(p_today_date, 'YYYY-MM-DD'), 'kind', 'distance', 'meters', p_today_meters)
               when 'rest' then jsonb_build_object('date', to_char(p_today_date, 'YYYY-MM-DD'), 'kind', 'rest')
               else 'null'::jsonb
             end,
    'updatedAt', to_char(p_aggregated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'source', p_source)
$$;

-- 공개 7개 필드(R6): 입력 시각 대신 KST 날짜와 늦음 여부. stale은 부르는 순간 now() 기준(36:00 정각은 정상, 초과는 늦음).
create or replace function private.training_public_json(
  p_approved_at timestamptz, p_start date, p_total bigint, p_today_date date, p_today_kind text, p_today_meters integer,
  p_aggregated_at timestamptz, p_source text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'approvedAt', to_char(p_approved_at at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
    'trainingStartDate', coalesce(to_char(p_start, 'YYYY-MM-DD'), 'TBD'),
    'totalMeters', p_total,
    'today', case p_today_kind
               when 'distance' then jsonb_build_object('date', to_char(p_today_date, 'YYYY-MM-DD'), 'kind', 'distance', 'meters', p_today_meters)
               when 'rest' then jsonb_build_object('date', to_char(p_today_date, 'YYYY-MM-DD'), 'kind', 'rest')
               else 'null'::jsonb
             end,
    'updatedOn', to_char(p_aggregated_at at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
    'stale', (now() - p_aggregated_at) > interval '36 hours',
    'source', p_source)
$$;

create or replace function private.training_digest(p_content jsonb)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(sha256(convert_to(p_content::text, 'UTF8')), 'hex') $$;

create or replace function private.training_current_entries()
returns table (kst_date date, seq bigint, action text, kind text, meters integer)
language sql
stable
set search_path = ''
as $$
  select distinct on (e.kst_date) e.kst_date, e.seq, e.action, e.kind, e.meters
    from private.training_manual_entries e
   order by e.kst_date, e.seq desc
$$;

-- 현재 입력으로 새 pending을 만든다. 호출자가 설정 행을 잠근 뒤에만 부른다.
-- T5(R1): aggregated_at = 가장 마지막 기록 입력(최대 seq 줄)의 entered_at. 기록을 넣은 직후면 지금 시각과 같고,
--         다시 공개·시작일 저장만 했으면 원래 시각이 유지된다. today_date = 그 시각의 KST 날짜.
-- 기록이 하나도 없으면 null(대기본 없음).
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

-- ---------------------------------------------------------------------
-- 4. 관리자 함수 (authenticated만, 승인된 관리자 확인)
-- ---------------------------------------------------------------------

-- 날짜별 기록 넣기·고치기. p_expected_seq = 화면이 본 그날의 현재 seq(입력이 없던 날은 null).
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

-- 날짜 기록 지우기(사유 필수).
create or replace function public.training_admin_clear_entry(p_date date, p_expected_seq bigint, p_reason text)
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
  if v_reason is null then perform private.training_fail('REASON_REQUIRED'); end if;

  select c.seq, c.action, c.kind, c.meters into v_cur from private.training_current_entries() c where c.kst_date = p_date;
  if p_expected_seq is distinct from v_cur.seq then perform private.training_fail('ENTRY_CHANGED', '40001'); end if;
  if v_cur.seq is null or v_cur.action = 'clear' then
    return jsonb_build_object('changed', false, 'seq', v_cur.seq);
  end if;

  insert into private.training_manual_entries (kst_date, action, replaces_seq, reason, entered_by)
  values (p_date, 'clear', v_cur.seq, v_reason, v_actor)
  returning seq into v_seq;

  insert into private.training_events (event_type, entry_seq, actor_id, reason, detail)
  values ('entry_clear', v_seq, v_actor, v_reason, jsonb_build_object(
    'date', to_char(p_date, 'YYYY-MM-DD'), 'from', jsonb_build_object('kind', v_cur.kind, 'meters', v_cur.meters)));

  v_snap := private.training_create_pending(v_actor, 'manual_entry', null);
  return jsonb_build_object('changed', true, 'seq', v_seq, 'pendingId', v_snap);
end $$;

-- 시작일 저장(null = TBD). 기존 pending은 새 pending으로 교체된다(r3 N3). 기록이 하나도 없으면 pendingId는 null.
-- 새 pending의 집계 시각은 마지막 기록 입력 시각 그대로다(T5: 시작일 저장 시각이 아니다).
create or replace function public.training_admin_set_start_date(p_date date, p_expected_version bigint, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_set private.training_settings;
  v_reason text := private.training_clean_reason(p_reason);
  v_snap uuid;
begin
  select * into v_set from private.training_settings for update;
  if p_expected_version is distinct from v_set.version then perform private.training_fail('VERSION_CONFLICT', '40001'); end if;
  if p_date is not null and not coalesce(p_date <= private.training_kst_today(), false) then perform private.training_fail('FUTURE_DATE'); end if;
  if p_date is not distinct from v_set.training_start_date then
    return jsonb_build_object('changed', false, 'version', v_set.version);
  end if;

  update private.training_settings
     set training_start_date = p_date, version = v_set.version + 1, updated_at = now(), updated_by = v_actor;

  insert into private.training_events (event_type, actor_id, reason, detail)
  values ('start_date_set', v_actor, v_reason, jsonb_build_object(
    'from', coalesce(to_char(v_set.training_start_date, 'YYYY-MM-DD'), 'TBD'),
    'to', coalesce(to_char(p_date, 'YYYY-MM-DD'), 'TBD')));

  v_snap := private.training_create_pending(v_actor, 'start_date', null);
  return jsonb_build_object('changed', true, 'version', v_set.version + 1, 'pendingId', v_snap);
end $$;

-- 승인: 화면이 본 pending의 digest와 같아야 한다.
create or replace function public.training_admin_approve(p_snapshot_id uuid, p_expected_digest text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_set private.training_settings;
  v_snap private.training_snapshots;
  v_reason text := private.training_clean_reason(p_reason);
  v_max_seq bigint;
  v_prev uuid;
  v_now timestamptz := now();
begin
  select * into v_set from private.training_settings for update;
  select * into v_snap from private.training_snapshots where id = p_snapshot_id;

  -- 확인 순서(R4): ① 잠금·읽기 ② 멱등(이 id가 지금 approved이고 digest 같음 → changed:false) ③ NOT_PENDING(superseded·withdrawn·rejected·없음 포함)
  -- ④ SUPERSEDED ⑤ START_DATE_CHANGED ⑥ DIGEST_MISMATCH ⑦ SOURCE_NOT_ACTIVE ⑧ APPROVAL_BEFORE_UPDATE ⑨ BLOCKED_UNDECIDED.
  if v_snap.id is not null and v_snap.status = 'approved' and v_snap.content_digest = p_expected_digest then
    return jsonb_build_object('changed', false, 'snapshotId', v_snap.id);
  end if;
  if not coalesce(v_snap.status = 'pending', false) then perform private.training_fail('NOT_PENDING', '55000'); end if;

  select coalesce(max(seq), 0) into v_max_seq from private.training_manual_entries;
  if not coalesce(v_snap.source_entry_seq = v_max_seq, false) then perform private.training_fail('SUPERSEDED', '40001'); end if;
  if v_snap.training_start_date is distinct from v_set.training_start_date then perform private.training_fail('START_DATE_CHANGED', '40001'); end if;
  if not coalesce(v_snap.content_digest = p_expected_digest, false) then perform private.training_fail('DIGEST_MISMATCH', '40001'); end if;
  if not coalesce(v_snap.source = v_set.active_source, false) then perform private.training_fail('SOURCE_NOT_ACTIVE', '55000'); end if;
  if not coalesce((v_now at time zone 'Asia/Seoul')::date >= (v_snap.aggregated_at at time zone 'Asia/Seoul')::date, false) then
    perform private.training_fail('APPROVAL_BEFORE_UPDATE');
  end if;
  if v_snap.blocked_reason is not null then perform private.training_fail('BLOCKED_UNDECIDED', '55000'); end if;

  for v_prev in select s.id from private.training_snapshots s where s.status = 'approved' loop
    update private.training_snapshots set status = 'superseded', decided_at = v_now, decided_by = v_actor where id = v_prev;
    insert into private.training_events (event_type, snapshot_id, actor_id, detail)
    values ('snapshot_superseded', v_prev, v_actor, jsonb_build_object('from', 'approved'));
  end loop;

  update private.training_snapshots
     set status = 'approved', approved_at = v_now, approved_by = v_actor, decided_at = v_now, decided_by = v_actor
   where id = v_snap.id;
  insert into private.training_events (event_type, snapshot_id, actor_id, reason, detail)
  values ('snapshot_approved', v_snap.id, v_actor, v_reason, jsonb_build_object('total_meters', v_snap.total_meters));
  return jsonb_build_object('changed', true, 'snapshotId', v_snap.id);
end $$;

create or replace function public.training_admin_reject(p_snapshot_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_snap private.training_snapshots;
  v_reason text := private.training_clean_reason(p_reason);
begin
  perform 1 from private.training_settings for update;
  if v_reason is null then perform private.training_fail('REASON_REQUIRED'); end if;
  select * into v_snap from private.training_snapshots where id = p_snapshot_id;
  if v_snap.status = 'rejected' then return jsonb_build_object('changed', false, 'snapshotId', v_snap.id); end if;
  if not coalesce(v_snap.status = 'pending', false) then perform private.training_fail('NOT_PENDING', '55000'); end if;
  update private.training_snapshots set status = 'rejected', decided_at = now(), decided_by = v_actor where id = v_snap.id;
  insert into private.training_events (event_type, snapshot_id, actor_id, reason)
  values ('snapshot_rejected', v_snap.id, v_actor, v_reason);
  return jsonb_build_object('changed', true, 'snapshotId', v_snap.id);
end $$;

-- 공개 중단: 카드가 사라진다. 남은 pending도 무효(superseded)로 바꾼다(R5).
-- 다시 공개하려면 중단 뒤에 만든 새 pending(입력, 시작일 저장, 다시 공개)을 승인해야 한다.
create or replace function public.training_admin_withdraw(p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_reason text := private.training_clean_reason(p_reason);
  v_id uuid;
  v_pending uuid;
begin
  perform 1 from private.training_settings for update;
  if v_reason is null then perform private.training_fail('REASON_REQUIRED'); end if;
  select s.id into v_id from private.training_snapshots s where s.status = 'approved';
  select s.id into v_pending from private.training_snapshots s where s.status = 'pending';
  if v_id is null and v_pending is null then return jsonb_build_object('changed', false); end if;
  if v_id is not null then
    update private.training_snapshots set status = 'withdrawn', decided_at = now(), decided_by = v_actor where id = v_id;
    insert into private.training_events (event_type, snapshot_id, actor_id, reason)
    values ('snapshot_withdrawn', v_id, v_actor, v_reason);
  end if;
  if v_pending is not null then
    update private.training_snapshots set status = 'superseded', decided_at = now(), decided_by = v_actor where id = v_pending;
    insert into private.training_events (event_type, snapshot_id, actor_id, reason, detail)
    values ('snapshot_superseded', v_pending, v_actor, v_reason, jsonb_build_object('from', 'pending', 'by', 'withdraw'));
  end if;
  return jsonb_build_object('changed', true, 'snapshotId', v_id, 'voidedPendingId', v_pending);
end $$;

create or replace function public.training_admin_republish(p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_set private.training_settings;
  v_reason text := private.training_clean_reason(p_reason);
  v_snap uuid;
begin
  select * into v_set from private.training_settings for update;
  if not coalesce(v_set.active_source = 'admin_manual', false) then perform private.training_fail('SOURCE_NOT_ACTIVE', '55000'); end if;
  v_snap := private.training_create_pending(v_actor, 'republish', v_reason);
  if v_snap is null then perform private.training_fail('NO_ENTRIES', '55000'); end if;
  return jsonb_build_object('changed', true, 'pendingId', v_snap);
end $$;

-- 관리자 화면 읽기. 입력자 id는 내보내지 않고 본인 여부만 알린다.
create or replace function public.training_admin_overview(p_days integer default 62)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.training_assert_admin();
  v_set private.training_settings;
  v_days integer := least(greatest(coalesce(p_days, 62), 1), 1100);
  v_today date := private.training_kst_today();
begin
  select * into v_set from private.training_settings;
  return jsonb_build_object(
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'settings', jsonb_build_object(
      'trainingStartDate', to_char(v_set.training_start_date, 'YYYY-MM-DD'),
      'activeSource', v_set.active_source,
      'version', v_set.version),
    'approved', (select jsonb_build_object(
        'id', s.id,
        'approvedAt', to_char(s.approved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'content', private.training_content_json(s.training_start_date, s.total_meters, s.today_date, s.today_kind, s.today_meters, s.aggregated_at, s.source))
      from private.training_snapshots s where s.status = 'approved'),
    'pending', (select jsonb_build_object(
        'id', s.id,
        'digest', s.content_digest,
        'createdFrom', s.created_from,
        'blockedReason', s.blocked_reason,
        'content', private.training_content_json(s.training_start_date, s.total_meters, s.today_date, s.today_kind, s.today_meters, s.aggregated_at, s.source))
      from private.training_snapshots s where s.status = 'pending'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'date', to_char(c.kst_date, 'YYYY-MM-DD'), 'seq', c.seq, 'action', c.action, 'kind', c.kind, 'meters', c.meters)
        order by c.kst_date desc)
      from private.training_current_entries() c where c.kst_date > v_today - v_days), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'type', e.event_type, 'at', to_char(e.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'byMe', e.actor_id = v_actor, 'reason', e.reason, 'detail', e.detail) order by e.id desc)
      from (select * from private.training_events order by id desc limit 30) e), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 5. 공개 읽기
-- ---------------------------------------------------------------------
create or replace function public.training_public_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.training_public_json(s.approved_at, s.training_start_date, s.total_meters, s.today_date, s.today_kind,
                                      s.today_meters, s.aggregated_at, s.source)
    from private.training_snapshots s
   where s.status = 'approved'
$$;

-- ---------------------------------------------------------------------
-- 6. 실행 권한: 모두 회수한 뒤 필요한 역할에만 준다
-- ---------------------------------------------------------------------
revoke all on function private.training_append_only_guard() from public, anon, authenticated, service_role;
revoke all on function private.training_entries_replaces_guard() from public, anon, authenticated, service_role;
revoke all on function private.training_settings_guard() from public, anon, authenticated, service_role;
revoke all on function private.training_snapshots_guard() from public, anon, authenticated, service_role;
revoke all on function private.training_fail(text, text) from public, anon, authenticated, service_role;
revoke all on function private.training_assert_admin() from public, anon, authenticated, service_role;
revoke all on function private.training_kst_today() from public, anon, authenticated, service_role;
revoke all on function private.training_clean_reason(text) from public, anon, authenticated, service_role;
revoke all on function private.training_content_json(date, bigint, date, text, integer, timestamptz, text) from public, anon, authenticated, service_role;
revoke all on function private.training_public_json(timestamptz, date, bigint, date, text, integer, timestamptz, text) from public, anon, authenticated, service_role;
revoke all on function private.training_digest(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.training_current_entries() from public, anon, authenticated, service_role;
revoke all on function private.training_create_pending(uuid, text, text) from public, anon, authenticated, service_role;

revoke all on function public.training_admin_set_entry(date, text, integer, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_clear_entry(date, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_set_start_date(date, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_approve(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_reject(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_withdraw(text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_republish(text) from public, anon, authenticated, service_role;
revoke all on function public.training_admin_overview(integer) from public, anon, authenticated, service_role;
revoke all on function public.training_public_snapshot() from public, anon, authenticated, service_role;

grant execute on function public.training_admin_set_entry(date, text, integer, bigint, text) to authenticated;
grant execute on function public.training_admin_clear_entry(date, bigint, text) to authenticated;
grant execute on function public.training_admin_set_start_date(date, bigint, text) to authenticated;
grant execute on function public.training_admin_approve(uuid, text, text) to authenticated;
grant execute on function public.training_admin_reject(uuid, text) to authenticated;
grant execute on function public.training_admin_withdraw(text) to authenticated;
grant execute on function public.training_admin_republish(text) to authenticated;
grant execute on function public.training_admin_overview(integer) to authenticated;
grant execute on function public.training_public_snapshot() to anon, authenticated;
