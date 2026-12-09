-- ADMIN-LIST-COLUMNS PRECHECK(읽기만, 한 줄). state: before(적용 전, ok_to_apply) / after(applied_ok) / partial
with f as (
  select
    (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_list_campaigns(uuid)')) as list_md5,
    (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)')) as search_md5,
    to_regclass('public.participation_refund_accounts') is not null
      and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'payment_account_id') as r3_ready,
    (select count(*) from (values ('public.participation_admin_list_campaigns(uuid)'), ('public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)')) v(s)
      where to_regprocedure(v.s) is not null and has_function_privilege('service_role', to_regprocedure(v.s), 'execute')) as sr_exec,
    (select count(*) from (values ('public.participation_admin_list_campaigns(uuid)'), ('public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)')) v(s), (values ('anon'), ('authenticated')) r(role)
      where to_regprocedure(v.s) is not null and has_function_privilege(r.role, to_regprocedure(v.s), 'execute')) as client_exec
)
select
  case when list_md5 = '9bb20225bc8ce675ab936f6fe49f1ba3' and search_md5 = '2a696734c491415e0992e20c55f8538e' then 'before'
       when list_md5 = '1203f4c97d9d569c102bc846ef59af44' and search_md5 = '114bfa1dbb4a52252612d2096ae5aeea' then 'after'
       else 'partial' end as state,
  (r3_ready and list_md5 = '9bb20225bc8ce675ab936f6fe49f1ba3' and search_md5 = '2a696734c491415e0992e20c55f8538e') as ok_to_apply,
  (list_md5 = '1203f4c97d9d569c102bc846ef59af44' and search_md5 = '114bfa1dbb4a52252612d2096ae5aeea' and sr_exec = 2 and client_exec = 0) as applied_ok,
  r3_ready, sr_exec, client_exec
from f;
