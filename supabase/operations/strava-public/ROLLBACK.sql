-- STRAVA-PUBLIC ROLLBACK(한 트랜잭션). 20261211150000이 더한 것을 지우고 두 함수를 20261209250000 본문으로 되돌린다.
-- 지우는 것: 공개 함수, 스위치 함수, 스위치 표, 11칸 넣기 함수, 수집 표 함수·번호, 묘비 표, 연결 번호 하한 트리거·칸, 활동 표 visibility·public_hold_seq·last_ticket 칸(Strava에서 다시 받을 수 있는 값).
-- 되돌리는 것: 넣기(9칸)·이벤트 받기·정리 함수를 20261209250000 본문으로.
-- 남는 것: 연결, 활동 줄(visibility 칸만 빠짐), 웹훅 대기열, 감사 기록(strava.public_on·off 기록 포함).
-- 반드시 앱을 먼저 앞 배포로 되돌린 뒤 실행한다(새 앱은 p_visibility·p_fetch_ticket을 넘기고 번호 함수를 불러서, 되돌린 DB에서는 수집이 실패한다).
-- 적용한 판(PRECHECK state=after)이 아니면 멈춘다.
begin;
do $guard$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' and column_name = 'visibility')
     or to_regclass('private.strava_public_settings') is null
     or to_regprocedure('public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean)') is not null
     or to_regprocedure('public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint)') is null
     or to_regprocedure('public.strava_admin_set_public(uuid, boolean)') is null
     or to_regprocedure('public.strava_public_snapshot()') is null
     or to_regprocedure('public.strava_service_fetch_ticket()') is null
     or to_regclass('private.strava_activity_tombstones') is null
     or to_regclass('private.strava_fetch_seq') is null
     or to_regprocedure('private.strava_connection_ticket_floor()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_connection' and column_name = 'ticket_floor')
     or position('HOME-STRAVA' in coalesce((select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean)')), '')) = 0 then
    raise exception 'STRAVA-PUBLIC ROLLBACK: 적용한 판이 아닙니다(PRECHECK state 확인)';
  end if;
end $guard$;

drop function public.strava_public_snapshot();
drop function public.strava_admin_set_public(uuid, boolean);
drop table private.strava_public_settings;
drop function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint);
drop function public.strava_service_fetch_ticket();
drop trigger strava_connection_ticket_floor on private.strava_connection;
drop function private.strava_connection_ticket_floor();
alter table private.strava_connection drop column ticket_floor;
drop table private.strava_activity_tombstones;
drop sequence private.strava_fetch_seq;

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
  return jsonb_build_object('ok', true, 'activities', v_acts, 'events', v_events);
end;
$$;

alter table private.strava_activities drop column visibility, drop column public_hold_seq, drop column last_ticket;

revoke all on function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean) from public, anon, authenticated, service_role;
grant execute on function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean) to service_role;
commit;
