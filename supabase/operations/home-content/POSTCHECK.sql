-- HOME-CONTENT POSTCHECK(읽기만, 적용 뒤 전용, 한 줄 j). 적용 전에 돌리면 없는 표·함수 때문에 오류가 나는 것이 정상이다.
-- 적용 직후: version 1, 감사 0, is_default true(공개값 = 지금 홈 기본값). 관리자가 저장한 뒤에는 version·감사가 늘고 is_default가 false일 수 있다.
-- 권한: anon은 공개 함수만, authenticated는 공개·관리 함수(관리 함수는 함수 안에서 승인 관리자만 통과), service_role은 실행 0, 표 직접 권한 0.
with p as (select public.home_content_public() as v),
d(v) as (select jsonb_build_object(
  'hero', jsonb_build_object(
    'eyebrow', 'Wonderful_Odyssey',
    'titleLines', jsonb_build_array('지구 한 바퀴,', '페달로 잇는', 'mission'),
    'titleAccent', '페달',
    'lead', '원더풀의 자전거 세계일주 도전 계획. 자전거 한 대로 대륙과 마을을 잇는 길을 준비하고, 그 이야기를 블로그·Threads·Instagram에 남길 계획입니다.',
    'departureLabel', '부산항 출항 예정일',
    'departureDate', 'TBD',
    'note', '게시가 확인된 글만 아래에 모아 보여드리고, 채널별 준비 상태도 함께 안내합니다. 구독·신청 기능은 없습니다.'),
  'metrics', jsonb_build_object(
    'eyebrow', '숫자로 보는 도전',
    'title', '출항 전에는 훈련으로, 출항 뒤에는 길 위에서',
    'trainingDailyMeters', 38500,
    'trainingDays', 1000,
    'trainingGoalMeters', 38500000,
    'journeyPlanKm', 31929,
    'journeyPlanScopeLabel', '자전거 구간',
    'journeySegments', 13,
    'journeyDaysEstimate', 400))),
f as (
  select
    (select count(*) from private.home_content) as rows_n,
    (select version from private.home_content) as version,
    (select count(*) from private.home_content_events) as events_n,
    (select private.home_content_check(c.content) is null from private.home_content c) as content_valid,
    (select v = (select v from d) from p) as is_default,
    (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from p, jsonb_object_keys(v) k) as public_keys,
    (select (v -> 'metrics' ->> 'trainingGoalMeters')::bigint = (v -> 'metrics' ->> 'trainingDailyMeters')::bigint * (v -> 'metrics' ->> 'trainingDays')::bigint from p) as goal_ok,
    has_function_privilege('anon', 'public.home_content_public()', 'EXECUTE') as anon_public,
    has_function_privilege('authenticated', 'public.home_content_public()', 'EXECUTE') as auth_public,
    has_function_privilege('anon', 'public.home_content_admin_save(jsonb, bigint, text)', 'EXECUTE')
      or has_function_privilege('anon', 'public.home_content_admin_overview()', 'EXECUTE') as anon_admin,
    has_function_privilege('authenticated', 'public.home_content_admin_save(jsonb, bigint, text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.home_content_admin_overview()', 'EXECUTE') as auth_admin,
    has_function_privilege('service_role', 'public.home_content_public()', 'EXECUTE')
      or has_function_privilege('service_role', 'public.home_content_admin_save(jsonb, bigint, text)', 'EXECUTE')
      or has_function_privilege('service_role', 'public.home_content_admin_overview()', 'EXECUTE') as service_any,
    (select bool_or(has_table_privilege(r, t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
       from unnest(array['anon', 'authenticated', 'service_role']) r,
            unnest(array['private.home_content', 'private.home_content_events']) t) as table_priv_any,
    (select count(*) from pg_trigger g where not g.tgisinternal
       and g.tgrelid in ('private.home_content'::regclass, 'private.home_content_events'::regclass)) as triggers_n,
    (select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('private.home_content'::regclass, 'private.home_content_events'::regclass)) as rls_on
)
select jsonb_build_object(
  'rows', rows_n, 'version', version, 'events', events_n, 'content_valid', content_valid, 'is_default', is_default,
  'public_keys', public_keys, 'goal_ok', goal_ok,
  'anon_public', anon_public, 'auth_public', auth_public, 'anon_admin', anon_admin, 'auth_admin', auth_admin,
  'service_any', service_any, 'table_priv_any', table_priv_any, 'triggers', triggers_n, 'rls_on', rls_on,
  'ok', rows_n = 1 and content_valid and goal_ok and public_keys = '["hero", "metrics"]'::jsonb
        and anon_public and auth_public and not anon_admin and auth_admin and not service_any
        and not coalesce(table_priv_any, false) and triggers_n = 4 and rls_on
) as j
from f;
