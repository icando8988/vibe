-- STRAVA-PUBLIC APPLY(한 트랜잭션). 내용은 supabase/migrations/20261211150000_strava_public_snapshot.sql 그대로.
-- 적용 전 상태(PRECHECK state=before)가 아니면 아무것도 바꾸지 않고 멈춘다. 공개 스위치는 꺼진 채(false)로 만든다.
begin;
do $guard$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' and column_name = 'visibility')
     or to_regclass('private.strava_public_settings') is not null
     or to_regprocedure('public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean)') is null
     or to_regprocedure('public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint)') is not null
     or to_regprocedure('public.strava_admin_set_public(uuid, boolean)') is not null
     or to_regprocedure('public.strava_public_snapshot()') is not null
     or to_regprocedure('public.strava_service_fetch_ticket()') is not null
     or to_regclass('private.strava_activity_tombstones') is not null
     or to_regclass('private.strava_fetch_seq') is not null
     or to_regprocedure('private.strava_connection_ticket_floor()') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_connection' and column_name = 'ticket_floor')
     or position('HOME-STRAVA' in coalesce((select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean)')), 'HOME-STRAVA')) > 0
     or to_regprocedure('public.distribution_assert_admin_actor(uuid)') is null
     or to_regclass('public.audit_events') is null then
    raise exception 'STRAVA-PUBLIC: 적용 전 상태가 아닙니다(PRECHECK state 확인)';
  end if;
end $guard$;

-- HOME-STRAVA 공개 읽기(12-11 주인님 공개 허락, Master msg_682d1060bc56·msg_ada34fb35037, 계약 BE-STRAVA-PUBLIC-CONTRACT r2).
-- 1. 활동 표에 visibility(Strava 값 그대로)를 더한다. 옛 줄은 null이라 공개되지 않는다(is_private=false만으로는 공개로 보지 않음).
-- 2. 공개 스위치 표(기본 꺼짐). 켜기는 연결한 관리자 본인만, 끄기는 승인 관리자 누구나.
-- 3. public.strava_public_snapshot(): anon 실행. 스위치·연결·관리자 자격·공개 활동이 모두 있어야 값, 아니면 null.
-- 4. R2(Codex-test msg_d20ba77e07f0): 수집 표(fetch ticket)와 무효화 순서
--    - 수집은 시작 전에 strava_service_fetch_ticket()으로 번호를 받고, 넣을 때 그 번호를 함께 넘긴다.
--    - 웹훅 '바뀜'은 그 활동에 새 번호(public_hold_seq)를 찍고 visibility를 비운다. '삭제'·종류 바뀜 지움은 묘비(tombstone)에 새 번호를 남긴다.
--    - 넣을 때 번호가 없거나(옛 9칸·10칸 호출) 무효화 번호보다 앞서면 visibility는 null로 둔다. 묘비보다 앞선 응답은 줄을 다시 만들지 않는다.
--    - 넣기·이벤트 받기·지우기는 연결 줄을 잠가(for update) 차례로만 쓴다.
-- 6. R3(Master msg_4d1333117363): 연결이 생기거나 계정·connected_at이 바뀌면 그 연결의 번호 하한(ticket_floor)을 새로 찍는다.
--    하한 이하 번호(재연결 전에 시작한 수집)는 아무것도 쓰지 못한다. 활동마다 마지막 반영 번호(last_ticket)를 두어
--    더 새 응답이 반영된 뒤에 도착한 오래된 응답은 값·공개 범위를 덮어쓰지 못한다(stale).
-- 5. R2: 공개 허락은 켠 순간의 연결 세대(연결한 관리자·Strava 계정·connected_at)에 묶인다. 끊기·철회·탈퇴·계정 변경·같은 계정 재연결 뒤에는 다시 켜야 한다.
-- 관리자 화면 함수(strava_admin_overview 등)와 홈 수동 훈련 카드(training_public_snapshot)는 바꾸지 않는다.

alter table private.strava_activities
  add column visibility text check (visibility is null or visibility in ('everyone', 'followers_only', 'only_me')),
  add column public_hold_seq bigint check (public_hold_seq is null or public_hold_seq > 0),
  add column last_ticket bigint check (last_ticket is null or last_ticket > 0);

-- 수집 표와 무효화 표식이 함께 쓰는 번호(단조 증가). 값 자체는 순서 비교에만 쓴다.
create sequence private.strava_fetch_seq as bigint minvalue 1;
revoke all on sequence private.strava_fetch_seq from public, anon, authenticated, service_role;

-- 연결 세대 번호 하한: 연결이 생기거나(insert) 계정·connected_at이 바뀌면 새 번호. 그 전에 받은 수집 번호는 이 연결에서 무효.
alter table private.strava_connection add column ticket_floor bigint;
update private.strava_connection set ticket_floor = nextval('private.strava_fetch_seq');
create function private.strava_connection_ticket_floor()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.connected_at is distinct from old.connected_at or new.athlete_id is distinct from old.athlete_id then
    new.ticket_floor := nextval('private.strava_fetch_seq');
  end if;
  return new;
end;
$$;
revoke all on function private.strava_connection_ticket_floor() from public, anon, authenticated, service_role;
create trigger strava_connection_ticket_floor
  before insert or update on private.strava_connection
  for each row execute function private.strava_connection_ticket_floor();

-- 지운 활동의 묘비: 이 번호보다 먼저 시작한 수집 응답은 줄을 다시 만들지 못한다. 연결이 지워지면 함께 지워지고, 7일 뒤 정리된다.
create table private.strava_activity_tombstones (
  activity_id bigint primary key check (activity_id > 0),
  connection_id smallint not null default 1 references private.strava_connection (id) on delete cascade,
  seq bigint not null check (seq > 0),
  removed_at timestamptz not null default now()
);
revoke all on table private.strava_activity_tombstones from public, anon, authenticated, service_role;

create table private.strava_public_settings (
  id smallint primary key check (id = 1),
  enabled boolean not null default false,
  -- 켠 순간의 연결 세대. 지금 연결과 셋 다 같아야 공개된다.
  enabled_owner uuid,
  enabled_athlete bigint,
  enabled_connected_at timestamptz,
  check (not enabled or (enabled_owner is not null and enabled_athlete is not null and enabled_connected_at is not null)),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);
insert into private.strava_public_settings (id, enabled) values (1, false);
revoke all on table private.strava_public_settings from public, anon, authenticated, service_role;

-- 활동 넣기: 9칸 판을 지우고 visibility·수집 표 칸을 더한 판으로 바꾼다(옛 호출은 기본값 null로 그대로 동작, 공개 안 됨).
drop function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean);
create function public.strava_service_put_activity(
  p_athlete_id bigint,
  p_activity_id bigint,
  p_sport_type text,
  p_start_date_local date,
  p_start_at timestamptz,
  p_distance_m integer,
  p_moving_time_s integer,
  p_elevation_gain_m integer,
  p_is_private boolean,
  p_visibility text default null,
  p_fetch_ticket bigint default null
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_visibility text := case when p_visibility in ('everyone', 'followers_only', 'only_me') then p_visibility end;
  v_athlete bigint;
  v_floor bigint;
  v_n integer;
begin
  -- 연결 줄을 잠가 이벤트 받기·다른 넣기와 차례로만 쓴다.
  select c.athlete_id, c.ticket_floor into v_athlete, v_floor from private.strava_connection c where c.id = 1 for update;
  if not found or v_athlete is distinct from p_athlete_id then
    return 'ignored';
  end if;
  -- 지금 연결 세대보다 먼저 시작한 수집(재연결 전 번호)은 아무것도 쓰지 못한다.
  if p_fetch_ticket is not null and p_fetch_ticket <= coalesce(v_floor, 0) then
    return 'stale';
  end if;
  if p_sport_type is null or p_sport_type not in ('Ride', 'MountainBikeRide', 'GravelRide', 'EBikeRide', 'EMountainBikeRide', 'VirtualRide') then
    delete from private.strava_activities a where a.activity_id = p_activity_id;
    insert into private.strava_activity_tombstones as t (activity_id, seq) values (p_activity_id, nextval('private.strava_fetch_seq'))
    on conflict (activity_id) do update set seq = excluded.seq, removed_at = now();
    return 'removed';
  end if;
  -- 묘비보다 먼저 시작한 응답(또는 번호 없는 옛 호출)은 지운 줄을 되살리지 않는다.
  if exists (select 1 from private.strava_activity_tombstones t where t.activity_id = p_activity_id and coalesce(p_fetch_ticket, 0) <= t.seq) then
    return 'stale';
  end if;
  insert into private.strava_activities as a
    (activity_id, athlete_id, sport_type, start_date_local, start_at, distance_m, moving_time_s, elevation_gain_m, is_private, visibility, last_ticket, fetched_at)
  values (p_activity_id, p_athlete_id, p_sport_type, p_start_date_local, p_start_at,
          greatest(0, p_distance_m), greatest(0, p_moving_time_s), greatest(0, p_elevation_gain_m), coalesce(p_is_private, false),
          case when p_fetch_ticket is null then null else v_visibility end, p_fetch_ticket, now())
  on conflict (activity_id) do update
    set sport_type = excluded.sport_type, start_date_local = excluded.start_date_local, start_at = excluded.start_at,
        distance_m = excluded.distance_m, moving_time_s = excluded.moving_time_s, elevation_gain_m = excluded.elevation_gain_m,
        is_private = excluded.is_private,
        -- 번호 없는 호출·무효화 표식보다 먼저 시작한 응답은 공개 근거가 되지 못한다(null).
        visibility = case when p_fetch_ticket is null or p_fetch_ticket <= coalesce(a.public_hold_seq, 0) then null else excluded.visibility end,
        last_ticket = coalesce(p_fetch_ticket, a.last_ticket),
        fetched_at = now()
    -- 이미 더 새 응답이 반영됐으면(마지막 번호 이상) 오래된 응답은 덮어쓰지 못한다.
    where a.athlete_id = excluded.athlete_id
      and (p_fetch_ticket is null or a.last_ticket is null or p_fetch_ticket > a.last_ticket);
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return 'stale';
  end if;
  return 'saved';
end;
$$;

-- 이벤트 받기: 본문은 20261209250000과 같고, 삭제면 묘비를, 바뀜이면 무효화 표식을 찍는 줄만 더한다(같은 인자라 권한 그대로).
create or replace function public.strava_service_receive_event(
  p_object_type text,
  p_object_id bigint,
  p_aspect_type text,
  p_owner_id bigint,
  p_subscription_id bigint,
  p_event_time bigint,
  p_authorized_false boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c private.strava_connection%rowtype;
  v_id bigint;
begin
  select * into c from private.strava_connection where id = 1 for update;
  -- 구독 번호가 비었으면(우리 주소의 구독이 아직 없음) 진짜 이벤트가 올 수 없으므로 모두 무시한다.
  if not found or c.subscription_id is null or p_owner_id is distinct from c.athlete_id
     or p_subscription_id is distinct from c.subscription_id then
    return jsonb_build_object('result', 'ignored');
  end if;
  -- 철회는 이벤트만으로 지우지 않는다(서명이 없음). 서버가 바로 Strava에 토큰이 죽었는지 확인한 뒤 strava_service_deauthorize로 지운다.
  if coalesce(p_authorized_false, false) then
    return jsonb_build_object('result', 'verify_deauth', 'athlete_id', c.athlete_id::text);
  end if;
  update private.strava_connection set last_webhook_at = now() where id = 1;
  if p_object_type is distinct from 'activity' or p_object_id is null or p_object_id <= 0 then
    return jsonb_build_object('result', 'ignored');
  end if;
  if p_aspect_type = 'delete' then
    delete from private.strava_activities a where a.activity_id = p_object_id;
    -- HOME-STRAVA: 묘비에 새 번호. 이보다 먼저 시작한 수집 응답은 줄을 되살리지 못한다.
    insert into private.strava_activity_tombstones as t (activity_id, seq) values (p_object_id, nextval('private.strava_fetch_seq'))
    on conflict (activity_id) do update set seq = excluded.seq, removed_at = now();
    return jsonb_build_object('result', 'deleted');
  end if;
  if p_aspect_type not in ('create', 'update') or p_event_time is null or p_event_time <= 0 then
    return jsonb_build_object('result', 'ignored');
  end if;
  -- HOME-STRAVA: 바뀜(공개 범위 변경 포함)이 오면 다시 받아 확인할 때까지 공개에서 바로 뺀다. 다시 받은 값이 everyone이면 돌아온다.
  if p_aspect_type = 'update' then
    update private.strava_activities a set visibility = null, public_hold_seq = nextval('private.strava_fetch_seq')
     where a.activity_id = p_object_id and a.athlete_id = c.athlete_id;
    -- 아직 줄이 없으면(생김 처리 전) 묘비 표에 번호를 남겨, 그 전에 시작한 수집 응답이 줄을 만들지 못하게 한다(대기열의 새 조회만 만든다).
    if not found then
      insert into private.strava_activity_tombstones as t (activity_id, seq) values (p_object_id, nextval('private.strava_fetch_seq'))
      on conflict (activity_id) do update set seq = excluded.seq, removed_at = now();
    end if;
  end if;
  insert into private.strava_webhook_events (object_id, aspect_type, event_time)
  values (p_object_id, p_aspect_type, p_event_time)
  on conflict on constraint strava_webhook_events_once do nothing
  returning id into v_id;
  return jsonb_build_object('result', 'queued', 'id', v_id);
end;
$$;

-- 수집 표: 수집(목록·상세)을 시작하기 전에 받는다.
create function public.strava_service_fetch_ticket()
returns bigint
language sql
volatile
security definer
set search_path = ''
as $$
  select nextval('private.strava_fetch_seq');
$$;

-- 정리: 본문은 20261209250000과 같고, 7일 지난 묘비를 지우는 줄만 더한다.
create or replace function public.strava_service_purge()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_acts integer;
  v_events integer;
begin
  delete from private.strava_activities a where a.fetched_at < now() - interval '7 days';
  get diagnostics v_acts = row_count;
  delete from private.strava_webhook_events e
   where (e.status <> 'pending' and e.done_at < now() - interval '7 days') or e.received_at < now() - interval '7 days';
  get diagnostics v_events = row_count;
  -- HOME-STRAVA: 묘비도 7일
  delete from private.strava_activity_tombstones t where t.removed_at < now() - interval '7 days';
  return jsonb_build_object('ok', true, 'activities', v_acts, 'events', v_events);
end;
$$;

-- 공개 스위치: 켜기는 연결한 관리자 본인만(연결 없으면 거절), 끄기는 승인 관리자 누구나. 감사 기록을 남긴다.
-- 켤 때 지금 연결 세대(관리자·계정·connected_at)를 함께 적는다. 연결이 바뀌면 공개 함수가 null을 돌려준다.
create function public.strava_admin_set_public(p_actor_id uuid, p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c private.strava_connection%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_enabled is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', '켜기 또는 끄기를 골라 주세요.');
  end if;
  if p_enabled then
    select * into c from private.strava_connection x where x.id = 1 for update;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'NOT_CONNECTED', 'message', 'Strava 연결이 없어 공개를 켤 수 없습니다.');
    end if;
    if c.owner_user_id is distinct from p_actor_id then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Strava를 연결한 관리자만 공개를 켤 수 있습니다.');
    end if;
  end if;
  update private.strava_public_settings
     set enabled = p_enabled,
         enabled_owner = case when p_enabled then c.owner_user_id end,
         enabled_athlete = case when p_enabled then c.athlete_id end,
         enabled_connected_at = case when p_enabled then c.connected_at end,
         updated_at = now(), updated_by = p_actor_id
   where id = 1;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', case when p_enabled then 'strava.public_on' else 'strava.public_off' end, 'strava_public_settings', '1', null, null);
  return jsonb_build_object('ok', true, 'enabled', p_enabled);
end;
$$;

-- 공개 읽기: 계약 r2 모양 또는 null. 표는 anon에게 열지 않고 이 함수만 연다.
create function public.strava_public_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c private.strava_connection%rowtype;
  st private.strava_public_settings%rowtype;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_from date := (now() at time zone 'Asia/Seoul')::date - 6;
  v_synced timestamptz;
  v_total integer;
  v_out jsonb;
begin
  select * into st from private.strava_public_settings s where s.id = 1;
  if not found or not st.enabled then
    return null;
  end if;
  select * into c from private.strava_connection where id = 1;
  if not found or c.state = 'needs_reauth' then
    return null;
  end if;
  -- 켠 순간의 연결 세대와 같아야 한다(끊기·철회·탈퇴·계정 변경·재연결 뒤에는 다시 켜야 함).
  if st.enabled_owner is distinct from c.owner_user_id or st.enabled_athlete is distinct from c.athlete_id
     or st.enabled_connected_at is distinct from c.connected_at then
    return null;
  end if;
  -- 연결한 사람이 지금도 승인 관리자여야 한다(탈퇴는 연결이 지워지고, 권한을 잃으면 여기서 막힌다).
  if not exists (
    select 1 from public.role_assignments ra join public.profiles p on p.id = ra.user_id
    where ra.user_id = c.owner_user_id and ra.role = 'admin' and p.approval_status = 'approved'
  ) then
    return null;
  end if;

  select count(*) into v_total
  from private.strava_activities a
  where a.athlete_id = c.athlete_id and a.visibility = 'everyone' and a.is_private = false and a.last_ticket > c.ticket_floor
    and a.fetched_at >= now() - interval '7 days' and a.start_date_local between v_from and v_today;
  if v_total = 0 then
    return null;
  end if;
  v_synced := greatest(c.last_sync_at, (select max(a.fetched_at) from private.strava_activities a where a.athlete_id = c.athlete_id));

  with acts as (
    select a.activity_id, a.start_date_local as d, a.start_at, a.sport_type, a.distance_m, a.moving_time_s, a.elevation_gain_m
    from private.strava_activities a
    where a.athlete_id = c.athlete_id and a.visibility = 'everyone' and a.is_private = false and a.last_ticket > c.ticket_floor
      and a.fetched_at >= now() - interval '7 days' and a.start_date_local between v_from and v_today
  ),
  per_day as (select x.d, sum(x.distance_m)::bigint as m from acts x group by x.d),
  cal as (select (v_from + i) as d from generate_series(0, 6) as i),
  recent as (select * from acts x order by x.start_at desc, x.activity_id desc limit 100)
  select jsonb_build_object(
    'v', 1,
    'state', case when v_synced < now() - interval '26 hours' then 'stale' else 'ok' end,
    'period', jsonb_build_object('from', v_from, 'to', v_today),
    'synced_at', v_synced,
    'today_ridden', exists (select 1 from acts x where x.d = v_today),
    'summary', (select jsonb_build_object(
        'ride_m', sum(x.distance_m)::bigint,
        'ride_days', count(distinct x.d),
        'moving_time_s', sum(x.moving_time_s)::bigint,
        'elevation_gain_m', sum(x.elevation_gain_m)::bigint,
        'avg_speed_kmh', case when sum(x.moving_time_s) > 0 then round(sum(x.distance_m) * 3.6 / sum(x.moving_time_s), 1) end)
      from acts x),
    'days', (select jsonb_agg(jsonb_build_object('date', k.d, 'ride_m', coalesce(t.m, 0), 'goal_met', coalesce(t.m, 0) >= 38500) order by k.d)
      from cal k left join per_day t on t.d = k.d),
    'activities', (select jsonb_agg(jsonb_build_object(
        'id', y.activity_id::text, 'date', y.d, 'sport_type', y.sport_type,
        'distance_m', y.distance_m, 'moving_time_s', y.moving_time_s, 'elevation_gain_m', y.elevation_gain_m,
        'avg_speed_kmh', case when y.moving_time_s > 0 then round(y.distance_m * 3.6 / y.moving_time_s, 1) end,
        'strava_url', 'https://www.strava.com/activities/' || y.activity_id::text) order by y.start_at desc, y.activity_id desc)
      from recent y),
    'activities_truncated', v_total > 100
  ) into v_out;
  return v_out;
end;
$$;

revoke all on function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_fetch_ticket() from public, anon, authenticated, service_role;
revoke all on function public.strava_admin_set_public(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.strava_public_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint) to service_role;
grant execute on function public.strava_service_fetch_ticket() to service_role;
grant execute on function public.strava_admin_set_public(uuid, boolean) to service_role;
grant execute on function public.strava_public_snapshot() to anon, authenticated;

commit;
