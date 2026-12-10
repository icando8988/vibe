-- STRAVA-ADMIN ROLLBACK: Strava 표 셋·함수 15개 삭제(받은 기록·토큰은 지워짐, Strava 쪽 허락은 남으니 먼저 화면에서 "연결 끊기" 권장)
-- + 키 저장소 provider 목록에서 Strava 두 칸만 뺌(허브 뒤면 wordpress_app_password는 남김). 키 저장소에 Strava 키가 남아 있으면 멈춤(관리자 키 화면에서 먼저 지우기).
begin;
do $guard$
begin
  if to_regclass('private.strava_connection') is null or to_regclass('private.strava_activities') is null
     or to_regclass('private.strava_webhook_events') is null
     or array_remove((select array_agg(m[1] order by m[1] collate "C") from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
      where c.conrelid = 'public.distribution_operator_api_keys'::regclass and c.conname = 'distribution_operator_api_keys_provider_check'), 'wordpress_app_password') is distinct from array['anthropic_api_key', 'apify_api_key', 'cronjob_org_api_key', 'facebook_app_id', 'facebook_app_secret', 'gemini_api_key', 'instagram_app_id', 'instagram_app_secret', 'instagram_unified_config_id', 'openai_api_key', 'perplexity_api_key', 'pexels_api_key', 'pixabay_api_key', 'strava_client_id', 'strava_client_secret', 'threads_app_id', 'threads_app_secret', 'youtube_api_key']::text[] then
    raise exception 'STRAVA-ADMIN ROLLBACK 멈춤: 적용한 판이 아닙니다.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.distribution_operator_api_keys k where k.provider in ('strava_client_id', 'strava_client_secret')) then
    raise exception 'STRAVA-ADMIN ROLLBACK 멈춤: 키 저장소에 Strava 키가 남아 있습니다. 관리자 키 화면에서 먼저 지워 주세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;

drop function public.strava_admin_status(uuid);
drop function public.strava_admin_overview(uuid, integer);
drop function public.strava_admin_disconnect(uuid, text);
drop function public.strava_service_save_connection(uuid, bigint, text, text, integer, integer, text, text, text, timestamptz);
drop function public.strava_service_read_token();
drop function public.strava_service_rotate_token(bigint, integer, integer, text, text, text, timestamptz);
drop function public.strava_service_mark_reauth(bigint);
drop function public.strava_service_note(boolean, timestamptz, bigint);
drop function public.strava_service_put_activity(bigint, bigint, text, date, timestamptz, integer, integer, integer, boolean);
drop function public.strava_service_prune_window(bigint, timestamptz, bigint[]);
drop function public.strava_service_receive_event(text, bigint, text, bigint, bigint, bigint, boolean);
drop function public.strava_service_deauthorize(bigint);
drop function public.strava_service_claim_events(integer);
drop function public.strava_service_finish_event(bigint, boolean);
drop function public.strava_service_purge();
drop table private.strava_webhook_events;
drop table private.strava_activities;
drop table private.strava_connection;

do $narrow$
declare
  v_hub boolean;
begin
  select 'wordpress_app_password' = any (((select array_agg(m[1] order by m[1] collate "C") from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
      where c.conrelid = 'public.distribution_operator_api_keys'::regclass and c.conname = 'distribution_operator_api_keys_provider_check'))::text[]) into v_hub;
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
        'instagram_unified_config_id'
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
        'wordpress_app_password'
      ));
  end if;
end;
$narrow$;
commit;
