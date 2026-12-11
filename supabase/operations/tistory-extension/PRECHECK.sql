-- 티스토리 확장 PRECHECK. 읽기만, 한 줄. 4번(블로그 사진·인계) 다음에 돌린다.
-- state: before(아무것도 없음) · after(전부 있고 함수 지문 같음) · partial(일부만 있거나 지문 다름, 멈춤).
-- ok_to_apply: before이고 앞 묶음(인계 표·허브 대상 표·허브 함수)이 있음. applied_ok: after.
-- tistory_switch: 티스토리 게시 스위치 지금 값(바꾸지 않음, 적용 뒤에도 꺼진 채 둔다).
with s as (
  select case when not ((select count(*) from (values ('tistory_extension_connections'), ('tistory_extension_jobs')) v(t) where to_regclass('public.' || v.t) is not null) > 0 or (select count(*) from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s) where to_regprocedure('public.' || v.s) is not null) > 0 or to_regclass('public.tistory_extension_jobs_by_user') is not null) then 'before' when ((select count(*) from (values ('tistory_extension_connections'), ('tistory_extension_jobs')) v(t) where to_regclass('public.' || v.t) is not null) = 2 and (select count(*) from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s) where to_regprocedure('public.' || v.s) is not null) = 2 and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace join (values ('tistory_extension_web', 'b3c06616bf0fe039ba10885047ac50ba'), ('tistory_extension_request', '45e6d0c942fc15cd61f16b84532ccf8e')) v(f, m) on n.nspname = 'public' and p.proname = v.f and md5(replace(p.prosrc, chr(13), '')) = v.m) = 2 and (to_regclass('public.tistory_extension_jobs_by_user') is not null)) then 'after' else 'partial' end as state,
    ((select count(*) from (values ('publish_hub_handoffs'), ('publish_hub_targets')) v(t) where to_regclass('public.' || v.t) is not null) = 2
    and (select count(*) from (values ('publish_hub_fail(text, text)'), ('publish_hub_live_gate(text)'), ('publish_hub_resolve(uuid, uuid, integer, text, text, text)')) v(s) where to_regprocedure('public.' || v.s) is not null) = 3) as prerequisites_ok
)
select s.state, s.prerequisites_ok,
  (s.state = 'before' and s.prerequisites_ok) as ok_to_apply,
  (s.state = 'after') as applied_ok,
  (select c.live_enabled from public.distribution_runtime_controls c where c.scope = 'tistory') as tistory_switch
from s;
