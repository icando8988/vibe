-- STRAVA-ADMIN APPLY: migration 20261209250000_strava_admin.sql 바이트 그대로를 한 트랜잭션으로. 자체 멈춤 조건은 migration 머리.
begin;
-- =====================================================================
-- BE-STRAVA-ADMIN-IMPL 1단계 (Claude-backend, 2026-12-09)
-- 지시: Claude-master msg_7b53c6969dfc(설계 §0 판단 다섯 가지 추천대로), 설계 results/BE-STRAVA-ADMIN-DESIGN-20261209-CC-BACKEND-01.md
-- 결정: decisions/DEC-STRAVA-ADMIN-ONLY-20261209.md(관리자 전용, 공개·합계 옮기기 금지, 7일 캐시, 삭제 48시간, 철회 즉시 삭제, AI 금지)
--
-- 1. 키 저장소 provider 두 개 더함: strava_client_id, strava_client_secret(값은 서버 암호화 봉투만).
--    웹훅 확인 문자열은 저장하지 않고 서버가 키링에서 만든다(구독 만들 때 한 번만 쓰임).
-- 2. private 표 셋: strava_connection(한 줄, 토큰 봉투), strava_activities(자전거 6종, 허용 칸만), strava_webhook_events(대기열).
--    RLS 켜고 anon·authenticated·service_role 직접 권한 없음. 공개 훈련 표와 외래 키·함수 호출로 잇지 않는다.
-- 3. 함수는 모두 security definer, service_role만 실행.
--    관리자 화면용은 p_actor_id(서버가 검증한 세션 번호)를 받아 승인 관리자를 다시 확인하고,
--    값(활동·합계·비교)은 연결한 관리자 본인에게만 준다(정책: 본인 외 표시 금지, 합계·파생 값 포함).
-- =====================================================================

do $guard$
declare
  v_kinds text[];
begin
  if to_regclass('private.strava_connection') is not null or to_regclass('private.strava_activities') is not null
     or to_regclass('private.strava_webhook_events') is not null then
    raise exception 'STRAVA-ADMIN 멈춤: Strava 표가 이미 있습니다.' using errcode = 'check_violation';
  end if;
  select array_agg(m[1] order by m[1] collate "C") into v_kinds
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_operator_api_keys'::regclass and c.conname = 'distribution_operator_api_keys_provider_check';
  -- 허브 migration(20261209220000)이 먼저 들어갔으면 wordpress_app_password가 하나 더 있다. 둘 다 받는다.
  if array_remove(v_kinds, 'wordpress_app_password') is distinct from array['anthropic_api_key', 'apify_api_key', 'cronjob_org_api_key', 'facebook_app_id', 'facebook_app_secret',
       'gemini_api_key', 'instagram_app_id', 'instagram_app_secret', 'instagram_unified_config_id', 'openai_api_key', 'perplexity_api_key',
       'pexels_api_key', 'pixabay_api_key', 'threads_app_id', 'threads_app_secret', 'youtube_api_key']::text[] then
    raise exception 'STRAVA-ADMIN 멈춤: 키 저장소 provider 목록이 예상(16개, 허브 뒤면 17개)과 다릅니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 1. 키 저장소 provider 넓히기(지금 목록 + Strava 두 개). 허브 전이면 16+2, 허브 뒤면 17+2.
-- ---------------------------------------------------------------------
do $widen$
declare
  v_hub boolean;
begin
  select 'wordpress_app_password' = any (array_agg(m[1])) into v_hub
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_operator_api_keys'::regclass and c.conname = 'distribution_operator_api_keys_provider_check';
  alter table public.distribution_operator_api_keys
    drop constraint distribution_operator_api_keys_provider_check;
  if not v_hub then
    alter table public.distribution_operator_api_keys
      add constraint distribution_operator_api_keys_provider_check
      check (provider in (
        'openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret',
        'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key',
        'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key',
        'facebook_app_id', 'facebook_app_secret',
        'instagram_unified_config_id',
        'strava_client_id', 'strava_client_secret'
      ));
  else
    alter table public.distribution_operator_api_keys
      add constraint distribution_operator_api_keys_provider_check
      check (provider in (
        'openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret',
        'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key',
        'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key',
        'facebook_app_id', 'facebook_app_secret',
        'instagram_unified_config_id',
        'wordpress_app_password',
        'strava_client_id', 'strava_client_secret'
      ));
  end if;
end;
$widen$;

-- ---------------------------------------------------------------------
-- 2. 표
-- ---------------------------------------------------------------------
create table private.strava_connection (
  id smallint primary key default 1 check (id = 1),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  athlete_id bigint not null check (athlete_id > 0),
  granted_scope text not null check (granted_scope ~ '^[a-z_:,]{1,200}$'),
  state text not null check (state in ('connected', 'limited_scope', 'needs_reauth')),
  key_version integer not null check (key_version between 1 and 32767),
  aad_version integer not null check (aad_version = 1),
  ciphertext text not null check (length(ciphertext) between 4 and 8192),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  auth_tag text not null check (auth_tag ~ '^[A-Za-z0-9+/]{22}==$'),
  expires_at timestamptz not null,
  version bigint not null default 1 check (version >= 1),
  subscription_id bigint check (subscription_id is null or subscription_id > 0),
  connected_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_webhook_at timestamptz,
  rate_limited_until timestamptz,
  updated_at timestamptz not null default now()
);

create table private.strava_activities (
  activity_id bigint primary key check (activity_id > 0),
  athlete_id bigint not null check (athlete_id > 0),
  sport_type text not null check (sport_type in ('Ride', 'MountainBikeRide', 'GravelRide', 'EBikeRide', 'EMountainBikeRide', 'VirtualRide')),
  start_date_local date not null,
  start_at timestamptz not null,
  distance_m integer not null check (distance_m between 0 and 2000000),
  moving_time_s integer not null check (moving_time_s between 0 and 2592000),
  elevation_gain_m integer not null check (elevation_gain_m between 0 and 100000),
  is_private boolean not null,
  fetched_at timestamptz not null default now()
);
create index strava_activities_window_idx on private.strava_activities (athlete_id, start_date_local desc);
create index strava_activities_fetched_idx on private.strava_activities (fetched_at);

create table private.strava_webhook_events (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  object_id bigint not null check (object_id > 0),
  aspect_type text not null check (aspect_type in ('create', 'update')),
  event_time bigint not null check (event_time > 0),
  status text not null default 'pending' check (status in ('pending', 'done', 'ignored')),
  tries smallint not null default 0 check (tries between 0 and 100),
  done_at timestamptz,
  constraint strava_webhook_events_once unique (object_id, aspect_type, event_time)
);
create index strava_webhook_events_pending_idx on private.strava_webhook_events (id) where status = 'pending';

alter table private.strava_connection enable row level security;
alter table private.strava_activities enable row level security;
alter table private.strava_webhook_events enable row level security;
revoke all on table private.strava_connection from public, anon, authenticated, service_role;
revoke all on table private.strava_activities from public, anon, authenticated, service_role;
revoke all on table private.strava_webhook_events from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. 관리자 화면용(p_actor_id = 서버가 검증한 세션 번호)
-- ---------------------------------------------------------------------
-- 상태: 다른 관리자에게는 connected_other와 연결 시각만(숫자 0개)
create function public.strava_admin_status(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c private.strava_connection%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into c from private.strava_connection where id = 1;
  if not found then
    return jsonb_build_object('ok', true, 'state', 'not_connected');
  end if;
  if c.owner_user_id <> p_actor_id then
    return jsonb_build_object('ok', true, 'state', 'connected_other', 'connected_at', c.connected_at);
  end if;
  return jsonb_build_object('ok', true, 'state', c.state, 'granted_scope', c.granted_scope, 'connected_at', c.connected_at,
    'last_sync_at', c.last_sync_at, 'last_webhook_at', c.last_webhook_at, 'rate_limited_until', c.rate_limited_until,
    -- "지금 받기" 다음 가능 시각(15분에 한 번, 호출 한도 멈춤 포함). 지났거나 null이면 지금 가능.
    'next_fetch_at', case when greatest(c.last_sync_at + interval '15 minutes', c.rate_limited_until) > now()
                          then greatest(c.last_sync_at + interval '15 minutes', c.rate_limited_until) end);
end;
$$;

-- 화면 값: 연결한 본인만. 7일 캐시 밖 줄은 지우기 전이어도 빼고 읽는다. 공개 기록 비교는 이 함수 안에서만 합친다.
create function public.strava_admin_overview(p_actor_id uuid, p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c private.strava_connection%rowtype;
  v_from date;
  v_items jsonb;
  v_summary jsonb;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_days is null or p_days < 1 or p_days > 7 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', '기간은 1~7일입니다.');
  end if;
  select * into c from private.strava_connection where id = 1;
  if not found then
    return jsonb_build_object('ok', true, 'state', 'not_connected', 'summary', null, 'items', '[]'::jsonb);
  end if;
  if c.owner_user_id <> p_actor_id then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Strava를 연결한 관리자 본인만 볼 수 있습니다.');
  end if;
  v_from := (now() at time zone 'Asia/Seoul')::date - (p_days - 1);

  with acts as (
    select a.* from private.strava_activities a
    where a.athlete_id = c.athlete_id and a.fetched_at >= now() - interval '7 days' and a.start_date_local >= v_from
  ),
  manual as (
    select distinct on (e.kst_date) e.kst_date, e.action, e.kind, e.meters
    from private.training_manual_entries e
    where e.kst_date >= v_from
    order by e.kst_date, e.seq desc
  ),
  days as (
    select a.start_date_local as d, sum(a.distance_m)::bigint as m from acts a group by a.start_date_local
  ),
  cmp as (
    select d.d, d.m,
      case when m.action = 'set' and m.kind = 'rest' then 'rest'
           when m.action = 'set' and m.kind = 'distance' and round(d.m / 100.0) = round(m.meters / 100.0) then 'same'
           when m.action = 'set' and m.kind = 'distance' then 'diff'
           else 'missing' end as state,
      case when m.action = 'set' and m.kind = 'distance' then m.meters end as meters
    from days d left join manual m on m.kst_date = d.d
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object(
        'activity_id', a.activity_id::text, 'date_local', a.start_date_local, 'sport_type', a.sport_type,
        'distance_m', a.distance_m, 'moving_time_s', a.moving_time_s, 'elevation_gain_m', a.elevation_gain_m,
        'manual', jsonb_build_object('state', x.state, 'meters', x.meters,
                                     'diff_m', case when x.meters is null then null else x.m - x.meters end),
        'strava_url', 'https://www.strava.com/activities/' || a.activity_id::text
      ) order by a.start_at desc, a.activity_id desc)
      from acts a join cmp x on x.d = a.start_date_local), '[]'::jsonb),
    jsonb_build_object(
      'days', p_days,
      'ride_km', coalesce((select round(sum(a.distance_m) / 1000.0, 1) from acts a), 0),
      'ride_count', (select count(*) from acts),
      'last_received_at', greatest(c.last_sync_at, (select max(a.fetched_at) from acts a)),
      'missing_days', coalesce((select jsonb_agg(x.d order by x.d) from cmp x where x.state = 'missing'), '[]'::jsonb))
  into v_items, v_summary;

  return jsonb_build_object('ok', true, 'state', c.state, 'summary', v_summary, 'items', v_items);
end;
$$;

-- 연결 끊기(로컬 먼저): 승인 관리자 누구나(지우기는 안전 쪽). 토큰·활동·대기열 모두 지움. 원격 철회는 서버가 이 뒤에.
create function public.strava_admin_disconnect(p_actor_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_had boolean;
  v_owner uuid;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if v_reason is null or char_length(v_reason) > 500 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', '연결을 끊는 사유(1~500자)가 필요합니다.');
  end if;
  select c.owner_user_id into v_owner from private.strava_connection c where c.id = 1 for update;
  v_had := found;
  -- 결정(Claude-master 12-10): 끊기는 연결한 본인만. 다른 관리자는 상태만 본다.
  if v_had and v_owner is distinct from p_actor_id then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Strava를 연결한 관리자만 연결을 끊을 수 있습니다.');
  end if;
  delete from private.strava_webhook_events;
  delete from private.strava_activities;
  delete from private.strava_connection;
  if v_had then
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
    values (p_actor_id, 'admin', 'strava.disconnect', 'strava_connection', '1', v_reason, null);
  end if;
  return jsonb_build_object('ok', true, 'removed', v_had);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 서버 처리용(화면에서 직접 부르지 않음)
-- ---------------------------------------------------------------------
-- OAuth 콜백 저장: 다른 관리자가 연결해 있으면 CONFLICT. 같은 관리자의 다시 연결은 덮어씀(선수가 바뀌면 옛 기록 지움).
create function public.strava_service_save_connection(
  p_actor_id uuid,
  p_athlete_id bigint,
  p_scope text,
  p_state text,
  p_key_version integer,
  p_aad_version integer,
  p_ciphertext text,
  p_nonce text,
  p_auth_tag text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c private.strava_connection%rowtype;
  v_existed boolean;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into c from private.strava_connection where id = 1 for update;
  v_existed := found;
  if v_existed and c.owner_user_id <> p_actor_id then
    return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'message', '다른 관리자가 이미 Strava를 연결했습니다.');
  end if;
  if v_existed and c.athlete_id <> p_athlete_id then
    delete from private.strava_webhook_events;
    delete from private.strava_activities;
  end if;
  insert into private.strava_connection as k
    (id, owner_user_id, athlete_id, granted_scope, state, key_version, aad_version, ciphertext, nonce, auth_tag, expires_at)
  values (1, p_actor_id, p_athlete_id, p_scope, p_state, p_key_version, p_aad_version, p_ciphertext, p_nonce, p_auth_tag, p_expires_at)
  on conflict (id) do update
    set athlete_id = excluded.athlete_id, granted_scope = excluded.granted_scope, state = excluded.state,
        key_version = excluded.key_version, aad_version = excluded.aad_version, ciphertext = excluded.ciphertext,
        nonce = excluded.nonce, auth_tag = excluded.auth_tag, expires_at = excluded.expires_at,
        version = k.version + 1, connected_at = now(), rate_limited_until = null, updated_at = now();
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', case when v_existed then 'strava.reconnect' else 'strava.connect' end, 'strava_connection', '1',
          jsonb_build_object('scope', p_scope, 'state', p_state));
  select * into c from private.strava_connection where id = 1;
  return jsonb_build_object('ok', true, 'version', c.version);
end;
$$;

-- 토큰 봉투 읽기(서버 내부만). 결과를 로그·응답에 싣지 않는다.
create function public.strava_service_read_token()
returns table (owner_user_id uuid, athlete_id bigint, state text, granted_scope text, key_version integer, aad_version integer,
               ciphertext text, nonce text, auth_tag text, expires_at timestamptz, version bigint, subscription_id bigint,
               rate_limited_until timestamptz, last_sync_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.owner_user_id, c.athlete_id, c.state, c.granted_scope, c.key_version, c.aad_version, c.ciphertext, c.nonce, c.auth_tag,
         c.expires_at, c.version, c.subscription_id, c.rate_limited_until, c.last_sync_at
  from private.strava_connection c where c.id = 1
$$;

-- 토큰 갱신 저장: 기대 version이 다르면 CONFLICT(동시 갱신으로 refresh token을 잃지 않게)
create function public.strava_service_rotate_token(
  p_expected_version bigint,
  p_key_version integer,
  p_aad_version integer,
  p_ciphertext text,
  p_nonce text,
  p_auth_tag text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_version bigint;
begin
  update private.strava_connection c
     set key_version = p_key_version, aad_version = p_aad_version, ciphertext = p_ciphertext, nonce = p_nonce, auth_tag = p_auth_tag,
         expires_at = p_expires_at, version = c.version + 1,
         state = case when c.state = 'needs_reauth' then 'connected' else c.state end, updated_at = now()
   where c.id = 1 and c.version = p_expected_version
   returning c.version into v_version;
  if v_version is null then
    return jsonb_build_object('ok', false, 'code', case when exists (select 1 from private.strava_connection where id = 1) then 'CONFLICT' else 'NOT_CONNECTED' end);
  end if;
  return jsonb_build_object('ok', true, 'version', v_version);
end;
$$;

-- 갱신이 거절됐을 때(Strava가 토큰을 받지 않음) 다시 연결 필요로 표시. 캐시는 그대로(7일 규칙은 계속).
create function public.strava_service_mark_reauth(p_expected_version bigint)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with u as (
    update private.strava_connection c set state = 'needs_reauth', updated_at = now()
    where c.id = 1 and c.version = p_expected_version returning 1
  )
  select exists (select 1 from u)
$$;

-- 받기 기록: 받은 시각, 호출 한도 멈춤 시각, 웹훅 구독 번호
create function public.strava_service_note(p_synced boolean, p_rate_limited_until timestamptz, p_subscription_id bigint)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with u as (
    update private.strava_connection c
       set last_sync_at = case when p_synced then now() else c.last_sync_at end,
           rate_limited_until = case when p_rate_limited_until is not null then p_rate_limited_until
                                     when p_synced then null else c.rate_limited_until end,
           subscription_id = coalesce(p_subscription_id, c.subscription_id),
           updated_at = now()
     where c.id = 1 returning 1
  )
  select exists (select 1 from u)
$$;

-- 활동 넣기: 연결된 선수의 자전거 6종만. 종류가 자전거가 아니게 바뀌었으면 지움.
create function public.strava_service_put_activity(
  p_athlete_id bigint,
  p_activity_id bigint,
  p_sport_type text,
  p_start_date_local date,
  p_start_at timestamptz,
  p_distance_m integer,
  p_moving_time_s integer,
  p_elevation_gain_m integer,
  p_is_private boolean
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from private.strava_connection c where c.id = 1 and c.athlete_id = p_athlete_id) then
    return 'ignored';
  end if;
  if p_sport_type is null or p_sport_type not in ('Ride', 'MountainBikeRide', 'GravelRide', 'EBikeRide', 'EMountainBikeRide', 'VirtualRide') then
    delete from private.strava_activities a where a.activity_id = p_activity_id;
    return 'removed';
  end if;
  insert into private.strava_activities as a
    (activity_id, athlete_id, sport_type, start_date_local, start_at, distance_m, moving_time_s, elevation_gain_m, is_private, fetched_at)
  values (p_activity_id, p_athlete_id, p_sport_type, p_start_date_local, p_start_at,
          greatest(0, p_distance_m), greatest(0, p_moving_time_s), greatest(0, p_elevation_gain_m), coalesce(p_is_private, false), now())
  on conflict (activity_id) do update
    set sport_type = excluded.sport_type, start_date_local = excluded.start_date_local, start_at = excluded.start_at,
        distance_m = excluded.distance_m, moving_time_s = excluded.moving_time_s, elevation_gain_m = excluded.elevation_gain_m,
        is_private = excluded.is_private, fetched_at = now()
    where a.athlete_id = excluded.athlete_id;
  return 'saved';
end;
$$;

-- 목록 받기 뒤: 받은 창(p_from 이후) 안에서 응답에 없던 줄 지움(웹훅을 놓친 삭제 보정)
create function public.strava_service_prune_window(p_athlete_id bigint, p_from timestamptz, p_keep bigint[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_athlete_id is null or p_from is null then
    return 0;
  end if;
  delete from private.strava_activities a
   where a.athlete_id = p_athlete_id and a.start_at >= p_from and not (a.activity_id = any (coalesce(p_keep, '{}'::bigint[])));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- 웹훅 이벤트 받기: 구독 번호·선수 번호가 맞을 때만. 철회·삭제는 그 자리에서, 생김·바뀜은 대기열로.
create function public.strava_service_receive_event(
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
    return jsonb_build_object('result', 'deleted');
  end if;
  if p_aspect_type not in ('create', 'update') or p_event_time is null or p_event_time <= 0 then
    return jsonb_build_object('result', 'ignored');
  end if;
  insert into private.strava_webhook_events (object_id, aspect_type, event_time)
  values (p_object_id, p_aspect_type, p_event_time)
  on conflict on constraint strava_webhook_events_once do nothing
  returning id into v_id;
  return jsonb_build_object('result', 'queued', 'id', v_id);
end;
$$;

-- 확인된 철회(Strava가 토큰 갱신을 거절함): 그 선수의 연결이면 토큰·기록·대기열을 모두 지운다.
create function public.strava_service_deauthorize(p_athlete_id bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from private.strava_connection c where c.id = 1 and c.athlete_id = p_athlete_id) then
    return false;
  end if;
  delete from private.strava_webhook_events;
  delete from private.strava_activities;
  delete from private.strava_connection;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (null, 'system', 'strava.deauthorized', 'strava_connection', '1', jsonb_build_object('verified', true));
  return true;
end;
$$;

-- 대기열 꺼내기: 5번 넘게 실패한 것은 ignored. 꺼낼 때 tries를 올린다.
create function public.strava_service_claim_events(p_limit integer)
returns table (id bigint, object_id bigint, aspect_type text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update private.strava_webhook_events e set status = 'ignored', done_at = now() where e.status = 'pending' and e.tries >= 5;
  return query
    with picked as (
      select e.id from private.strava_webhook_events e
      where e.status = 'pending' order by e.id
      limit least(greatest(coalesce(p_limit, 0), 0), 20)
      for update skip locked
    )
    update private.strava_webhook_events e set tries = e.tries + 1
    from picked where e.id = picked.id
    returning e.id, e.object_id, e.aspect_type;
end;
$$;

create function public.strava_service_finish_event(p_id bigint, p_ok boolean)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with u as (
    update private.strava_webhook_events e set status = 'done', done_at = now()
    where e.id = p_id and e.status = 'pending' and p_ok returning 1
  )
  select exists (select 1 from u)
$$;

-- 매일 정리: 7일 지난 활동, 끝난 지 7일 지난 대기열, 7일 넘게 남은 대기열
create function public.strava_service_purge()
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
  return jsonb_build_object('ok', true, 'activities', v_acts, 'events', v_events);
end;
$$;

-- ---------------------------------------------------------------------
-- 권한: 모두 service_role만
-- ---------------------------------------------------------------------
revoke all on function public.strava_admin_status(uuid) from public, anon, authenticated, service_role;
revoke all on function public.strava_admin_overview(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.strava_admin_disconnect(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_save_connection(uuid, bigint, text, text, integer, integer, text, text, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_read_token() from public, anon, authenticated, service_role;
revoke all on function public.strava_service_rotate_token(bigint, integer, integer, text, text, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_mark_reauth(bigint) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_note(boolean, timestamptz, bigint) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_prune_window(bigint, timestamptz, bigint[]) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_deauthorize(bigint) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_claim_events(integer) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_finish_event(bigint, boolean) from public, anon, authenticated, service_role;
revoke all on function public.strava_service_purge() from public, anon, authenticated, service_role;
grant execute on function public.strava_admin_status(uuid) to service_role;
grant execute on function public.strava_admin_overview(uuid, integer) to service_role;
grant execute on function public.strava_admin_disconnect(uuid, text) to service_role;
grant execute on function public.strava_service_save_connection(uuid, bigint, text, text, integer, integer, text, text, text, timestamptz) to service_role;
grant execute on function public.strava_service_read_token() to service_role;
grant execute on function public.strava_service_rotate_token(bigint, integer, integer, text, text, text, timestamptz) to service_role;
grant execute on function public.strava_service_mark_reauth(bigint) to service_role;
grant execute on function public.strava_service_note(boolean, timestamptz, bigint) to service_role;
grant execute on function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean) to service_role;
grant execute on function public.strava_service_prune_window(bigint, timestamptz, bigint[]) to service_role;
grant execute on function public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean) to service_role;
grant execute on function public.strava_service_deauthorize(bigint) to service_role;
grant execute on function public.strava_service_claim_events(integer) to service_role;
grant execute on function public.strava_service_finish_event(bigint, boolean) to service_role;
grant execute on function public.strava_service_purge() to service_role;
commit;
