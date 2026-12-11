-- 공통 원문 ROLLBACK. 먼저 앱을 이전 판으로 되돌리고, 4번(블로그 사진·인계)이 있으면 그 ROLLBACK을 먼저 한다.
-- 멈춤(아무것도 안 바뀜): 적용된 상태가 아님 · 4번이 남아 있음 · 키트 글 연결·보관 미리보기·키트에서 가져온 원문(출처 hub 아님)이 하나라도 있음.
-- 지워지는 것: 원문 버전 기록(옛 판), 초안의 원문 판·출발 지문 칸, 원문의 출처·요청 키 칸. 원문과 초안의 지금 내용·사진·예약은 그대로다.
begin;
do $guard$
begin
  if (select count(*) from (values ('publish_hub_kit_copies'), ('publish_hub_handoffs')) v(t) where to_regclass('public.' || v.t) is not null) > 0 or to_regprocedure('public.publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid)') is not null then
    raise exception '공통 원문 ROLLBACK 멈춤: 블로그 사진·인계(4번)를 먼저 되돌려야 합니다.' using errcode = 'check_violation';
  end if;
  if (select count(*) from (values ('publish_hub_item_versions'), ('publish_hub_target_revisions'), ('publish_hub_kit_links')) v(t) where to_regclass('public.' || v.t) is not null) <> 3 or (select count(*) from (values ('publish_hub_capture_kit_post(uuid, text, text, uuid, jsonb)'), ('publish_hub_content_hash(text, text, text, text[], jsonb, integer, text)'), ('publish_hub_create_kit_post(uuid, uuid, integer, text, uuid, integer[], text[], text)'), ('publish_hub_create_target_from_source(uuid, uuid, integer, text, jsonb)'), ('publish_hub_first_line(text)'), ('publish_hub_get_kit_link(uuid, text, text)'), ('publish_hub_get_kit_post_images(uuid, text, text)'), ('publish_hub_get_source(uuid, uuid, integer)'), ('publish_hub_history_guard()'), ('publish_hub_html_to_text(text)'), ('publish_hub_is_stale(uuid, integer)'), ('publish_hub_item_versions_capture()'), ('publish_hub_kit_image_urls(uuid, text, text)'), ('publish_hub_list_sources(uuid, integer, text, timestamptz, uuid)'), ('publish_hub_list_target_revisions(uuid, uuid)'), ('publish_hub_preview_hash(jsonb)'), ('publish_hub_prune_versions(integer)'), ('publish_hub_refresh_target(uuid, uuid, integer, integer, jsonb, boolean)'), ('publish_hub_restore_target_revision(uuid, uuid, integer, integer)'), ('publish_hub_save_source(uuid, uuid, integer, uuid, text, text, text, text, text, text[], jsonb, integer, text)'), ('publish_hub_targets_source_init()'), ('publish_hub_text_to_html(text)')) v(s) where to_regprocedure('public.' || v.s) is not null) <> 22 or (select count(*) from information_schema.columns c join (values ('publish_hub_items', 'origin_channel'), ('publish_hub_items', 'origin_ref'), ('publish_hub_items', 'request_key'), ('publish_hub_targets', 'source_version'), ('publish_hub_targets', 'preview_source_hash')) v(t, c) on c.table_schema = 'public' and c.table_name = v.t and c.column_name = v.c) <> 5 or (select count(*) from pg_trigger g join pg_class r on r.oid = g.tgrelid join pg_namespace n on n.oid = r.relnamespace join (values ('publish_hub_items', 'publish_hub_item_versions_capture'), ('publish_hub_targets', 'publish_hub_targets_source_init'), ('publish_hub_item_versions', 'publish_hub_item_versions_guard'), ('publish_hub_item_versions', 'publish_hub_item_versions_no_truncate'), ('publish_hub_target_revisions', 'publish_hub_target_revisions_guard'), ('publish_hub_target_revisions', 'publish_hub_target_revisions_no_truncate')) v(t, g) on n.nspname = 'public' and r.relname = v.t and g.tgname = v.g where not g.tgisinternal) <> 6
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_image_in_use(text)')) is distinct from '960ab5d0e24e9ad79dbc9c4e60b39e85' or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_target_json(public.publish_hub_targets)')) is distinct from 'ef937b9c48607901c98a7d9f123ffa7a' or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_item_json(public.publish_hub_items)')) is distinct from 'cf718cad4cbb0856d20b2512e591a1fd' then
    raise exception '공통 원문 ROLLBACK 멈춤: 적용된 상태가 아닙니다.' using errcode = 'check_violation';
  end if;
  lock table public.publish_hub_items, public.publish_hub_targets, public.publish_hub_item_versions, public.publish_hub_target_revisions, public.publish_hub_kit_links in access exclusive mode;
  if exists (select 1 from public.publish_hub_kit_links) or exists (select 1 from public.publish_hub_target_revisions)
     or exists (select 1 from public.publish_hub_items where origin_channel <> 'hub') then
    raise exception '공통 원문 ROLLBACK 멈춤: 키트 글 연결·보관 미리보기·키트에서 가져온 원문이 남아 있습니다. DB는 그대로 두고 앱만 되돌려 주세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;
drop trigger publish_hub_item_versions_capture on public.publish_hub_items;
drop trigger publish_hub_targets_source_init on public.publish_hub_targets;

-- publish_hub_image_in_use: 20261210130000_publish_hub_image_cleanup.sql 본문 그대로
create or replace function public.publish_hub_image_in_use(p_path text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.publish_hub_items i where exists (select 1 from public.publish_hub_image_paths(i.images) x where x = p_path))
      or exists (select 1 from public.publish_hub_targets t where exists (select 1 from public.publish_hub_image_paths(t.preview) x where x = p_path))
$$;

-- publish_hub_target_json: 20261209220000_publish_hub.sql 본문 그대로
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
    'published_at', t.published_at, 'version', t.version, 'updated_at', t.updated_at);
$$;

-- publish_hub_item_json: 20261209220000_publish_hub.sql 본문 그대로
create or replace function public.publish_hub_item_json(i public.publish_hub_items)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id, 'title', i.title, 'body_html', i.body_html, 'summary', i.summary, 'tags', to_jsonb(i.tags),
    'images', i.images, 'cover_index', i.cover_index, 'link_url', i.link_url, 'version', i.version,
    'created_by', i.created_by, 'created_at', i.created_at, 'updated_at', i.updated_at, 'archived_at', i.archived_at);
$$;

drop table public.publish_hub_kit_links;
drop table public.publish_hub_target_revisions;
drop table public.publish_hub_item_versions;
drop function public.publish_hub_capture_kit_post(uuid, text, text, uuid, jsonb);
drop function public.publish_hub_content_hash(text, text, text, text[], jsonb, integer, text);
drop function public.publish_hub_create_kit_post(uuid, uuid, integer, text, uuid, integer[], text[], text);
drop function public.publish_hub_create_target_from_source(uuid, uuid, integer, text, jsonb);
drop function public.publish_hub_first_line(text);
drop function public.publish_hub_get_kit_link(uuid, text, text);
drop function public.publish_hub_get_kit_post_images(uuid, text, text);
drop function public.publish_hub_get_source(uuid, uuid, integer);
drop function public.publish_hub_history_guard();
drop function public.publish_hub_html_to_text(text);
drop function public.publish_hub_is_stale(uuid, integer);
drop function public.publish_hub_item_versions_capture();
drop function public.publish_hub_kit_image_urls(uuid, text, text);
drop function public.publish_hub_list_sources(uuid, integer, text, timestamptz, uuid);
drop function public.publish_hub_list_target_revisions(uuid, uuid);
drop function public.publish_hub_preview_hash(jsonb);
drop function public.publish_hub_prune_versions(integer);
drop function public.publish_hub_refresh_target(uuid, uuid, integer, integer, jsonb, boolean);
drop function public.publish_hub_restore_target_revision(uuid, uuid, integer, integer);
drop function public.publish_hub_save_source(uuid, uuid, integer, uuid, text, text, text, text, text, text[], jsonb, integer, text);
drop function public.publish_hub_targets_source_init();
drop function public.publish_hub_text_to_html(text);
drop index public.publish_hub_items_request_key_uq;
drop index public.publish_hub_items_origin_uq;
alter table public.publish_hub_items drop constraint publish_hub_items_origin_ref_kit;
alter table public.publish_hub_items drop column origin_channel, drop column origin_ref, drop column request_key;
alter table public.publish_hub_targets drop column source_version, drop column preview_source_hash;
commit;
