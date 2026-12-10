-- 발행 허브 H1 ROLLBACK: 허브 표·함수 삭제, 게시 스위치·API 키 provider 목록과 스위치 함수 둘을 옛 판으로.
-- 허브에 자료가 하나라도 있으면(원문·워드프레스 비밀번호·워드프레스/티스토리 스위치를 한 번이라도 바꿈) 멈춘다. 그때는 Claude-master에 알린다.
begin;
do $guard$
begin
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.distribution_set_live_control(uuid, text, boolean, integer, text)')) is distinct from '38ff58ae9eb4bd87d32bf675e72b4c55'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.distribution_get_live_controls(uuid)')) is distinct from '483cf32b8b29d85c62db6b4714905ce7'
     or to_regclass('public.publish_hub_items') is null then
    raise exception '허브 ROLLBACK 멈춤: 적용한 허브 판이 아닙니다. PRECHECK 결과를 알리세요.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.publish_hub_items)
     or exists (select 1 from public.distribution_operator_api_keys k where k.provider = 'wordpress_app_password')
     or exists (select 1 from public.distribution_runtime_controls c where c.scope in ('wordpress', 'tistory') and c.version <> 1)
     or exists (select 1 from public.distribution_runtime_control_events e where e.scope in ('wordpress', 'tistory')) then
    raise exception '허브 ROLLBACK 멈춤: 허브 자료(원문·워드프레스 비밀번호·스위치 변경 기록)가 있습니다. Claude-master에 알리세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;

drop trigger publish_hub_targets_guard on public.publish_hub_targets;
drop trigger publish_hub_targets_no_truncate on public.publish_hub_targets;
drop function public.publish_hub_save_item(uuid, uuid, integer, text, text, text, text[], jsonb, integer, text);
drop function public.publish_hub_archive_item(uuid, uuid, integer);
drop function public.publish_hub_save_target(uuid, uuid, text, jsonb, integer);
drop function public.publish_hub_queue(uuid, uuid, text[], timestamptz);
drop function public.publish_hub_cancel_target(uuid, uuid, integer);
drop function public.publish_hub_claim(text, integer, uuid);
drop function public.publish_hub_mark_final(uuid, text, text);
drop function public.publish_hub_note_kit_ref(uuid, text, text);
drop function public.publish_hub_record_result(uuid, text, text, text, text, text, text, text);
drop function public.publish_hub_resolve(uuid, uuid, integer, text, text, text);
drop function public.publish_hub_list_items(uuid, integer, boolean);
drop function public.publish_hub_get_item(uuid, uuid);
drop function public.publish_hub_get_settings(uuid);
drop function public.publish_hub_read_settings();
drop function public.publish_hub_save_settings(uuid, integer, text, text, integer, text, text);
drop function public.publish_hub_live_gate(text);
drop function public.distribution_get_hub_live_controls(uuid);
drop function public.publish_hub_fail(text, text);
drop function public.publish_hub_target_json(public.publish_hub_targets);
drop function public.publish_hub_item_json(public.publish_hub_items);
drop function public.publish_hub_settings_json(public.publish_hub_settings);
drop function public.publish_hub_sweep_leases();
drop function public.publish_hub_targets_guard();
drop table public.publish_hub_targets;
drop table public.publish_hub_items;
drop table public.publish_hub_settings;

create or replace function public.distribution_set_live_control(
  p_actor_id uuid,
  p_scope text,
  p_enabled boolean,
  p_expected_version integer,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.distribution_runtime_controls;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_scope is null or p_scope not in ('global', 'blog', 'threads', 'instagram') then
    raise exception 'unknown runtime control scope' using errcode = 'invalid_parameter_value';
  end if;
  if p_enabled is null or v_reason is null then
    raise exception 'enabled and reason are required' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'reason too long' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_row from public.distribution_runtime_controls c where c.scope = p_scope for update;
  if not found then
    raise exception 'runtime control row missing' using errcode = 'no_data_found';
  end if;

  if v_row.live_enabled = p_enabled then
    return jsonb_build_object('scope', v_row.scope, 'live_enabled', v_row.live_enabled, 'version', v_row.version, 'changed', false);
  end if;
  if p_expected_version is null or p_expected_version <> v_row.version then
    raise exception 'VERSION_CONFLICT: runtime control version changed' using errcode = 'serialization_failure';
  end if;

  perform pg_catalog.set_config('distribution.runtime_control_write', '1', true);
  update public.distribution_runtime_controls
     set live_enabled = p_enabled,
         reason = v_reason,
         version = v_row.version + 1,
         updated_by = p_actor_id,
         updated_at = now()
   where scope = p_scope;
  insert into public.distribution_runtime_control_events (scope, from_enabled, to_enabled, from_version, to_version, reason, actor_id)
  values (p_scope, v_row.live_enabled, p_enabled, v_row.version, v_row.version + 1, v_reason, p_actor_id);
  perform pg_catalog.set_config('distribution.runtime_control_write', '', true);

  return jsonb_build_object('scope', p_scope, 'live_enabled', p_enabled, 'version', v_row.version + 1, 'changed', true);
end;
$$;

create or replace function public.distribution_get_live_controls(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'scope', c.scope, 'live_enabled', c.live_enabled, 'version', c.version,
             'reason', c.reason, 'updated_by', c.updated_by, 'updated_at', c.updated_at)
           order by array_position(array['global', 'blog', 'threads', 'instagram'], c.scope))
    from public.distribution_runtime_controls c
  ), '[]'::jsonb);
end;
$$;

alter table public.distribution_runtime_controls disable trigger distribution_runtime_controls_guard_row;
delete from public.distribution_runtime_controls where scope in ('wordpress', 'tistory');
alter table public.distribution_runtime_controls enable trigger distribution_runtime_controls_guard_row;
alter table public.distribution_runtime_controls drop constraint distribution_runtime_controls_scope_check;
alter table public.distribution_runtime_controls add constraint distribution_runtime_controls_scope_check
  check (scope in ('global', 'blog', 'threads', 'instagram'));
alter table public.distribution_runtime_control_events drop constraint distribution_runtime_control_events_scope_check;
alter table public.distribution_runtime_control_events add constraint distribution_runtime_control_events_scope_check
  check (scope in ('global', 'blog', 'threads', 'instagram'));
alter table public.distribution_operator_api_keys drop constraint distribution_operator_api_keys_provider_check;
alter table public.distribution_operator_api_keys add constraint distribution_operator_api_keys_provider_check
  check (provider in ('openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret', 'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key', 'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key', 'facebook_app_id', 'facebook_app_secret', 'instagram_unified_config_id'));
commit;
