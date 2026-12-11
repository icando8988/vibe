-- 티스토리 확장 POSTCHECK. 읽기만, 한 줄, 적용 뒤에만. ok true여야 앱 배포로.
-- rollback_blockers: 발행 작업 행 수(0이어야 되돌리기 가능). connections_lost_on_rollback: 되돌리면 지워질 블로그 연결 수(다시 연결하면 됨).
select
  ((select count(*) from (values ('tistory_extension_connections'), ('tistory_extension_jobs')) v(t) where to_regclass('public.' || v.t) is not null) = 2 and (select count(*) from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s) where to_regprocedure('public.' || v.s) is not null) = 2 and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace join (values ('tistory_extension_web', 'b3c06616bf0fe039ba10885047ac50ba'), ('tistory_extension_request', '45e6d0c942fc15cd61f16b84532ccf8e')) v(f, m) on n.nspname = 'public' and p.proname = v.f and md5(replace(p.prosrc, chr(13), '')) = v.m) = 2 and (to_regclass('public.tistory_extension_jobs_by_user') is not null))
  and (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('tistory_extension_connections', 'tistory_extension_jobs'))
  and not exists (select 1 from (values ('tistory_extension_connections'), ('tistory_extension_jobs')) v(t) cross join (values ('anon'), ('authenticated'), ('service_role')) r(r) cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(p)
    where has_table_privilege(r.r, 'public.' || v.t, p.p))
  and not exists (select 1 from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s) cross join (values ('anon'), ('authenticated')) r(r)
    where has_function_privilege(r.r, 'public.' || v.s, 'EXECUTE'))
  and (select bool_and(has_function_privilege('service_role', 'public.' || v.s, 'EXECUTE')) from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s))
  as ok,
  (select count(*) from public.tistory_extension_jobs) as rollback_blockers,
  (select count(*) from public.tistory_extension_connections) as connections_lost_on_rollback;
