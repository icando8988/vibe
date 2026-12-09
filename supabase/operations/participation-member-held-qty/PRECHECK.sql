-- MEMBER-HELD-QTY PRECHECK(읽기만, 한 줄). state: before(적용 전, ok_to_apply) / after(applied_ok) / partial
with f as (
  select
    (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_member_held_qty(uuid, uuid)')) as held_md5,
    to_regprocedure('public.participation_member_held_qty(uuid, uuid)') is not null as fn_exists,
    coalesce(has_function_privilege('service_role', to_regprocedure('public.participation_member_held_qty(uuid, uuid)'), 'execute'), false) as sr_exec,
    (select count(*) from (values ('anon'), ('authenticated')) r(role)
      where to_regprocedure('public.participation_member_held_qty(uuid, uuid)') is not null and has_function_privilege(r.role, to_regprocedure('public.participation_member_held_qty(uuid, uuid)'), 'execute')) as client_exec
)
select
  case when not fn_exists then 'before' when held_md5 = '55464e9ce1ddd6befa53f3a17e828ccb' then 'after' else 'partial' end as state,
  not fn_exists as ok_to_apply,
  (held_md5 = '55464e9ce1ddd6befa53f3a17e828ccb' and sr_exec and client_exec = 0) as applied_ok,
  fn_exists, sr_exec, client_exec
from f;
