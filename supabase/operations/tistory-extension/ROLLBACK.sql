-- 티스토리 확장 ROLLBACK. 먼저 앱을 이전 판으로 되돌린다. 4번(블로그 사진·인계) ROLLBACK은 이것 다음에만 된다.
-- 멈춤(아무것도 안 바뀜): 적용된 상태가 아님 · 발행 작업 행이 하나라도 있음(발행 기록 보호).
-- 블로그 연결(연결 코드 지문)은 함께 지워진다. 다시 적용한 뒤 티스토리 메뉴에서 다시 연결하면 된다.
begin;
do $guard$
begin
  if not ((select count(*) from (values ('tistory_extension_connections'), ('tistory_extension_jobs')) v(t) where to_regclass('public.' || v.t) is not null) = 2 and (select count(*) from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s) where to_regprocedure('public.' || v.s) is not null) = 2 and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace join (values ('tistory_extension_web', 'b3c06616bf0fe039ba10885047ac50ba'), ('tistory_extension_request', '45e6d0c942fc15cd61f16b84532ccf8e')) v(f, m) on n.nspname = 'public' and p.proname = v.f and md5(replace(p.prosrc, chr(13), '')) = v.m) = 2 and (to_regclass('public.tistory_extension_jobs_by_user') is not null)) then
    raise exception '티스토리 확장 ROLLBACK 멈춤: 적용된 상태가 아닙니다.' using errcode = 'check_violation';
  end if;
  lock table public.tistory_extension_jobs, public.tistory_extension_connections in access exclusive mode;
  if exists (select 1 from public.tistory_extension_jobs) then
    raise exception '티스토리 확장 ROLLBACK 멈춤: 발행 작업 기록이 남아 있습니다. DB는 그대로 두고 앱만 되돌려 주세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;
drop function public.tistory_extension_web(uuid, text, jsonb);
drop function public.tistory_extension_request(text, text, uuid, jsonb);
drop table public.tistory_extension_jobs;
drop table public.tistory_extension_connections;
commit;
