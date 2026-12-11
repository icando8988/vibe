-- 사진 정리 안전장치 PRECHECK(읽기만, 한 줄). before: 두 함수가 앞 판, 새 개체 0 → ok_to_apply. after: 새 판, 새 개체 4, client_exec 0 → applied_ok.
with f as (
  select (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_new_image_missing(jsonb)')) as missing_md5,
         (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_image_still_unused(text[])')) as unused_md5,
         (select count(*) from (values ('publish_hub_image_deleting'), ('publish_hub_image_cleanup_quota')) v(t) where to_regclass('public.' || v.t) is not null)
           + (select count(*) from (values ('publish_hub_image_cleanup_used_today()'), ('publish_hub_image_cleanup_totals(integer)')) v(s) where to_regprocedure('public.' || v.s) is not null) as new_objects,
         (select count(*) from (values ('publish_hub_image_cleanup_used_today()'), ('publish_hub_image_cleanup_totals(integer)'), ('publish_hub_image_still_unused(text[])'), ('publish_hub_new_image_missing(jsonb)')) v(s), (values ('anon'), ('authenticated')) r(role)
           where to_regprocedure('public.' || v.s) is not null and has_function_privilege(r.role, to_regprocedure('public.' || v.s), 'execute')) as client_exec
)
select missing_md5, unused_md5, new_objects, client_exec,
  case when missing_md5 = '863ca20a0a97f44a6e69374aaeae0eb7' and unused_md5 = '59aa232d05e63913b2730f4fa1bb3db6' and new_objects = 0 then 'before'
       when missing_md5 = '605d65ffbc83ca596fb314c95dd4cb3a' and unused_md5 = '154ce470f27fabfcd779b56bf5d172ed' and new_objects = 4 then 'after'
       else 'unknown' end as state,
  (missing_md5 = '863ca20a0a97f44a6e69374aaeae0eb7' and unused_md5 = '59aa232d05e63913b2730f4fa1bb3db6' and new_objects = 0) as ok_to_apply,
  (missing_md5 = '605d65ffbc83ca596fb314c95dd4cb3a' and unused_md5 = '154ce470f27fabfcd779b56bf5d172ed' and new_objects = 4 and client_exec = 0) as applied_ok
from f;
