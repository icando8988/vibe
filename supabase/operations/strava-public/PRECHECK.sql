-- STRAVA-PUBLIC PRECHECK(읽기만, 한 줄 j). state: before(적용 전, ok_to_apply) / after(applied_ok) / partial
-- 판정: 활동 표 visibility 칸, 공개 스위치 표, 넣기 함수 판(9칸·10칸), 스위치·공개 함수, 이벤트 받기 본문 표시(HOME-STRAVA).
-- 공개 스위치 값과 공개 함수 결과는 POSTCHECK.sql(적용 뒤 전용)에서 본다.
-- 숫자 칸은 개수와 참거짓만 낸다(활동 번호·거리·날짜·선수 번호·토큰·범위는 읽지 않는다).
with f as (
  select
    exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' and column_name = 'visibility') as col_vis,
    to_regclass('private.strava_public_settings') is not null as settings_tbl,
    to_regprocedure('public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean)') is not null as put9,
    to_regprocedure('public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint)') is not null as put10,
    to_regprocedure('public.strava_admin_set_public(uuid, boolean)') is not null as set_fn,
    to_regprocedure('public.strava_public_snapshot()') is not null as snap_fn,
    to_regprocedure('public.strava_service_fetch_ticket()') is not null as ticket_fn,
    to_regclass('private.strava_activity_tombstones') is not null as tomb_tbl,
    to_regclass('private.strava_fetch_seq') is not null
      and to_regprocedure('private.strava_connection_ticket_floor()') is not null
      and exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_connection' and column_name = 'ticket_floor')
      and exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' and column_name = 'last_ticket') as seq_obj,
    to_regprocedure('private.strava_connection_ticket_floor()') is not null
      or exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_connection' and column_name = 'ticket_floor')
      or exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' and column_name = 'last_ticket') as r3_any,
    exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' and column_name = 'public_hold_seq') as col_hold,
    coalesce((select position('HOME-STRAVA' in p.prosrc) > 0 from pg_proc p
              where p.oid = to_regprocedure('public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean)')), false) as receive_marked,
    to_regprocedure('public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean)') is not null
      and to_regprocedure('public.strava_admin_overview(uuid, integer)') is not null
      and to_regprocedure('public.strava_service_deauthorize(bigint)') is not null
      and to_regclass('private.strava_activities') is not null
      and to_regclass('private.strava_connection') is not null as base_ok,
    to_regprocedure('public.distribution_assert_admin_actor(uuid)') is not null
      and to_regclass('public.audit_events') is not null
      and to_regclass('public.role_assignments') is not null as deps_ok,
    exists (select 1 from private.strava_connection) as connected,
    (select c.state from private.strava_connection c where c.id = 1) as conn_state,
    (select c.subscription_id is not null from private.strava_connection c where c.id = 1) as subscribed,
    (select floor(extract(epoch from now() - c.last_sync_at) / 3600)::int from private.strava_connection c where c.id = 1) as last_sync_age_h,
    (select count(*) from private.strava_activities) as activities,
    (select count(*) from private.strava_activities a
      where a.fetched_at >= now() - interval '7 days'
        and a.start_date_local between (now() at time zone 'Asia/Seoul')::date - 6 and (now() at time zone 'Asia/Seoul')::date) as in_window,
    -- 새 칸은 to_jsonb(행)으로 읽는다(적용 전이라 칸이 없어도 문장이 깨지지 않게)
    (select count(*) from private.strava_activities a where to_jsonb(a) ->> 'visibility' = 'everyone') as vis_everyone,
    (select count(*) from private.strava_activities a where to_jsonb(a) ->> 'visibility' is null) as vis_null,
    (select count(*) from private.strava_activities a
      where to_jsonb(a) ->> 'visibility' = 'everyone' and a.is_private = false and a.fetched_at >= now() - interval '7 days'
        and a.start_date_local between (now() at time zone 'Asia/Seoul')::date - 6 and (now() at time zone 'Asia/Seoul')::date) as public_in_window
)
select jsonb_build_object(
  'state', case when base_ok and not col_vis and not settings_tbl and put9 and not put10 and not set_fn and not snap_fn and not receive_marked
                     and not ticket_fn and not tomb_tbl and not seq_obj and not r3_any and not col_hold then 'before'
                when base_ok and col_vis and settings_tbl and not put9 and put10 and set_fn and snap_fn and receive_marked
                     and ticket_fn and tomb_tbl and seq_obj and col_hold then 'after'
                else 'partial' end,
  'ok_to_apply', base_ok and deps_ok and not col_vis and not settings_tbl and put9 and not put10 and not set_fn and not snap_fn and not receive_marked
                and not ticket_fn and not tomb_tbl and not seq_obj and not r3_any and not col_hold,
  'applied_ok', base_ok and deps_ok and col_vis and settings_tbl and not put9 and put10 and set_fn and snap_fn and receive_marked
                and ticket_fn and tomb_tbl and seq_obj and col_hold
                and has_function_privilege('service_role', 'public.strava_service_fetch_ticket()', 'execute')
                and not has_function_privilege('anon', 'public.strava_service_fetch_ticket()', 'execute')
                and not has_function_privilege('authenticated', 'public.strava_service_fetch_ticket()', 'execute')
                and has_function_privilege('anon', 'public.strava_public_snapshot()', 'execute')
                and not has_function_privilege('service_role', 'public.strava_public_snapshot()', 'execute')
                and not has_function_privilege('anon', 'public.strava_admin_set_public(uuid, boolean)', 'execute')
                and not has_function_privilege('authenticated', 'public.strava_admin_set_public(uuid, boolean)', 'execute')
                and has_function_privilege('service_role', 'public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean, text, bigint)', 'execute')
                and not has_table_privilege('anon', 'private.strava_public_settings', 'select')
                and not has_table_privilege('anon', 'private.strava_activity_tombstones', 'select'),
  'connected', connected, 'conn_state', conn_state, 'subscribed', subscribed, 'last_sync_age_h', last_sync_age_h,
  'activities', activities, 'in_window', in_window,
  'vis_everyone', case when col_vis then vis_everyone end,
  'vis_null', case when col_vis then vis_null end,
  'public_in_window', case when col_vis then public_in_window end
) as j
from f;
