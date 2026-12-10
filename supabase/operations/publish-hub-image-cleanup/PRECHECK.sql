-- 허브 사진 정리 PRECHECK(읽기만, 한 줄). 아무것도 바꾸지 않는다.
-- before: item·target 지문이 운영 판, new_objects 0 → ok_to_apply true
-- after: 지문이 새 판, new_objects 11(표 1 + 함수 10), client_exec 0, service_exec 6 → applied_ok true
-- 지문은 CR을 뺀 본문 md5(편집기에서 CRLF로 들어가도 같은 값).
with f as (
  select
    (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_save_item(uuid, uuid, integer, text, text, text, text[], jsonb, integer, text)')) as item_md5,
    (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_save_target(uuid, uuid, text, jsonb, integer)')) as target_md5,
    (select count(*) from (values ('publish_hub_image_paths(jsonb)'), ('publish_hub_image_in_use(text)'), ('publish_hub_image_stored(text[])'), ('publish_hub_new_image_missing(jsonb)'), ('publish_hub_image_cleanup_candidates(integer, integer)'), ('publish_hub_image_still_unused(text[])'), ('publish_hub_image_cleanup_mode()'), ('publish_hub_set_image_cleanup_mode(uuid, text, integer)'), ('publish_hub_get_image_cleanup(uuid)'), ('publish_hub_record_image_cleanup(text, integer, integer, integer, bigint)')) v(s) where to_regprocedure('public.' || v.s) is not null)
      + (case when to_regclass('public.publish_hub_image_cleanup') is not null then 1 else 0 end) as new_objects,
    (select count(*) from (values ('publish_hub_image_paths(jsonb)'), ('publish_hub_image_in_use(text)'), ('publish_hub_image_stored(text[])'), ('publish_hub_new_image_missing(jsonb)'), ('publish_hub_image_cleanup_candidates(integer, integer)'), ('publish_hub_image_still_unused(text[])'), ('publish_hub_image_cleanup_mode()'), ('publish_hub_set_image_cleanup_mode(uuid, text, integer)'), ('publish_hub_get_image_cleanup(uuid)'), ('publish_hub_record_image_cleanup(text, integer, integer, integer, bigint)')) v(s), (values ('anon'), ('authenticated')) r(role)
      where to_regprocedure('public.' || v.s) is not null and has_function_privilege(r.role, to_regprocedure('public.' || v.s), 'execute')) as client_exec,
    (select count(*) from (values ('publish_hub_image_cleanup_candidates(integer, integer)'), ('publish_hub_image_still_unused(text[])'), ('publish_hub_image_cleanup_mode()'), ('publish_hub_set_image_cleanup_mode(uuid, text, integer)'), ('publish_hub_get_image_cleanup(uuid)'), ('publish_hub_record_image_cleanup(text, integer, integer, integer, bigint)')) v(s)
      where to_regprocedure('public.' || v.s) is not null and has_function_privilege('service_role', to_regprocedure('public.' || v.s), 'execute')) as service_exec
)
select item_md5, target_md5, new_objects, client_exec, service_exec,
  case
    when item_md5 = '6a2e64aa0a2c7768b6698a62ae6a2e1a' and target_md5 = '152dfc8449e6aec4e855363a80d7a29d' and new_objects = 0 then 'before'
    when item_md5 = '865d97c8df25cd47ac4f748240b1cdb9' and target_md5 = 'd4907cad39c230b71c8b5325a2e3423d' and new_objects = 11 then 'after'
    else 'unknown'
  end as state,
  (item_md5 = '6a2e64aa0a2c7768b6698a62ae6a2e1a' and target_md5 = '152dfc8449e6aec4e855363a80d7a29d' and new_objects = 0) as ok_to_apply,
  (item_md5 = '865d97c8df25cd47ac4f748240b1cdb9' and target_md5 = 'd4907cad39c230b71c8b5325a2e3423d' and new_objects = 11 and client_exec = 0 and service_exec = 6) as applied_ok
from f;
