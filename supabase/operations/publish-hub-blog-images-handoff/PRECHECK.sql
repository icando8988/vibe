-- 블로그 사진·인계 PRECHECK(읽기만, 한 줄). before → ok_to_apply, after → applied_ok, 그 밖은 partial·unknown(적용·되돌리기 모두 멈춤).
with f as (
  select
    (select count(*) from (values ('publish_hub_kit_links')) v(t) where to_regclass('public.' || v.t) is not null) + (select count(*) from (values ('publish_hub_prune_versions(integer)')) v(s) where to_regprocedure('public.' || v.s) is not null) as common_source,
    (select count(*) from information_schema.columns c join (values ('blog_posts', 'extension_handoff_at')) v(t, c) on c.table_schema = 'public' and c.table_name = v.t and c.column_name = v.c) as blog_handoff_col,
    (select count(*) from (values ('publish_hub_kit_copies'), ('publish_hub_handoffs')) v(t) where to_regclass('public.' || v.t) is not null) as new_tables,
    (select count(*) from (values ('publish_hub_get_handoff(uuid, uuid)'), ('publish_hub_handoff_hash(text, text, text[])'), ('publish_hub_kit_copies_guard()'), ('publish_hub_kit_copy_candidates(integer, integer)'), ('publish_hub_list_tistory_queue(uuid, integer, timestamptz, uuid)'), ('publish_hub_mark_handoff_copied(uuid, uuid, text)'), ('publish_hub_record_handoff(uuid, text, text, text, text[])'), ('publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid)')) v(s) where to_regprocedure('public.' || v.s) is not null) as new_functions,
    (select count(*) from pg_trigger g join pg_class r on r.oid = g.tgrelid join pg_namespace n on n.oid = r.relnamespace join (values ('publish_hub_kit_copies', 'publish_hub_kit_copies_guard'), ('publish_hub_kit_copies', 'publish_hub_kit_copies_no_truncate')) v(t, g) on n.nspname = 'public' and r.relname = v.t and g.tgname = v.g where not g.tgisinternal) as new_triggers,
    (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_target_json(public.publish_hub_targets)')) as target_json_md5,
    (select count(*) from (values ('publish_hub_get_handoff(uuid, uuid)'), ('publish_hub_handoff_hash(text, text, text[])'), ('publish_hub_kit_copies_guard()'), ('publish_hub_kit_copy_candidates(integer, integer)'), ('publish_hub_list_tistory_queue(uuid, integer, timestamptz, uuid)'), ('publish_hub_mark_handoff_copied(uuid, uuid, text)'), ('publish_hub_record_handoff(uuid, text, text, text, text[])'), ('publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid)')) v(s), (values ('anon'), ('authenticated'), ('public')) r(role) where to_regprocedure('public.' || v.s) is not null and has_function_privilege(r.role, to_regprocedure('public.' || v.s), 'execute')) as client_exec
)
select f.*,
  case when common_source = 2 and blog_handoff_col = 1 and new_tables = 0 and new_functions = 0 and new_triggers = 0 and target_json_md5 = 'ef937b9c48607901c98a7d9f123ffa7a' then 'before'
       when new_tables = 2 and new_functions = 8 and new_triggers = 2 and target_json_md5 = 'aef15fd72089e14aff1a1ae0874f5e61' then 'after'
       when new_tables + new_functions + new_triggers > 0 then 'partial'
       else 'unknown' end as state,
  (common_source = 2 and blog_handoff_col = 1 and new_tables = 0 and new_functions = 0 and new_triggers = 0 and target_json_md5 = 'ef937b9c48607901c98a7d9f123ffa7a') as ok_to_apply,
  (new_tables = 2 and new_functions = 8 and new_triggers = 2 and target_json_md5 = 'aef15fd72089e14aff1a1ae0874f5e61' and client_exec = 0) as applied_ok
from f;
