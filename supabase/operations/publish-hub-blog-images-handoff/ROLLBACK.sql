-- 블로그 사진·인계 ROLLBACK. 먼저 앱을 이전 판으로 되돌린다. 공통 원문(3번)은 그대로 남는다.
-- 멈춤(아무것도 안 바뀜): 티스토리 확장(20261211170000)이 남아 있음 · 적용된 상태가 아님 · 사진 사본 등록이나 티스토리 인계 묶음이 하나라도 있음(공개 사본·사람 발행 기록 보호).
begin;
do $guard$
begin
  -- 티스토리 확장 함수는 인계 표를 쓰지만 plpgsql이라 DB 의존 관계가 없어, 표를 지우면 막히지 않고 함수만 깨진다.
  if to_regclass('public.tistory_extension_connections') is not null or to_regclass('public.tistory_extension_jobs') is not null
     or to_regprocedure('public.tistory_extension_web(uuid, text, jsonb)') is not null
     or to_regprocedure('public.tistory_extension_request(text, text, uuid, jsonb)') is not null then
    raise exception '블로그 사진·인계 ROLLBACK 멈춤: 티스토리 확장(20261211170000)이 남아 있어 먼저 지워야 합니다.' using errcode = 'check_violation';
  end if;
  if (select count(*) from (values ('publish_hub_kit_copies'), ('publish_hub_handoffs')) v(t) where to_regclass('public.' || v.t) is not null) <> 2 or (select count(*) from (values ('publish_hub_get_handoff(uuid, uuid)'), ('publish_hub_handoff_hash(text, text, text[])'), ('publish_hub_kit_copies_guard()'), ('publish_hub_kit_copy_candidates(integer, integer)'), ('publish_hub_list_tistory_queue(uuid, integer, timestamptz, uuid)'), ('publish_hub_mark_handoff_copied(uuid, uuid, text)'), ('publish_hub_record_handoff(uuid, text, text, text, text[])'), ('publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid)')) v(s) where to_regprocedure('public.' || v.s) is not null) <> 8 or (select count(*) from pg_trigger g join pg_class r on r.oid = g.tgrelid join pg_namespace n on n.oid = r.relnamespace join (values ('publish_hub_kit_copies', 'publish_hub_kit_copies_guard'), ('publish_hub_kit_copies', 'publish_hub_kit_copies_no_truncate')) v(t, g) on n.nspname = 'public' and r.relname = v.t and g.tgname = v.g where not g.tgisinternal) <> 2 or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_target_json(public.publish_hub_targets)')) is distinct from 'aef15fd72089e14aff1a1ae0874f5e61' then
    raise exception '블로그 사진·인계 ROLLBACK 멈춤: 적용된 상태가 아닙니다.' using errcode = 'check_violation';
  end if;
  lock table public.publish_hub_kit_copies, public.publish_hub_handoffs in access exclusive mode;
  if exists (select 1 from public.publish_hub_kit_copies) or exists (select 1 from public.publish_hub_handoffs) then
    raise exception '블로그 사진·인계 ROLLBACK 멈춤: 사진 사본 등록이나 티스토리 인계 묶음이 남아 있습니다. DB는 그대로 두고 앱만 되돌려 주세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- publish_hub_target_json: 20261210160000_publish_hub_common_source.sql 본문 그대로
create or replace function public.publish_hub_target_json(t public.publish_hub_targets)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'item_id', t.item_id, 'platform', t.platform, 'preview', t.preview, 'status', t.status,
    'scheduled_at', t.scheduled_at, 'queued_at', t.queued_at, 'kit_ref', t.kit_ref,
    'external_id', t.external_id, 'external_url', t.external_url,
    'error_code', t.error_code, 'error_message', t.error_message,
    'final_attempts', t.final_attempts, 'resend_approvals', t.resend_approvals,
    'final_sent', t.final_attempts > t.resend_approvals,
    'published_at', t.published_at, 'version', t.version, 'updated_at', t.updated_at,
    'source_version', t.source_version,
    'latest_version', (select i.version from public.publish_hub_items i where i.id = t.item_id),
    'stale', t.source_version is not null and public.publish_hub_is_stale(t.item_id, t.source_version),
    'edited', t.preview_source_hash is distinct from public.publish_hub_preview_hash(t.preview));
$$;

drop table public.publish_hub_handoffs;
drop table public.publish_hub_kit_copies;
drop function public.publish_hub_get_handoff(uuid, uuid);
drop function public.publish_hub_handoff_hash(text, text, text[]);
drop function public.publish_hub_kit_copies_guard();
drop function public.publish_hub_kit_copy_candidates(integer, integer);
drop function public.publish_hub_list_tistory_queue(uuid, integer, timestamptz, uuid);
drop function public.publish_hub_mark_handoff_copied(uuid, uuid, text);
drop function public.publish_hub_record_handoff(uuid, text, text, text, text[]);
drop function public.publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid);
commit;
