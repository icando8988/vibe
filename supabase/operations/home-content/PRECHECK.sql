-- HOME-CONTENT PRECHECK(읽기만, 한 줄 j). state: before(적용 전, ok_to_apply) / after(applied_ok) / partial(일부만 있음, 멈추고 보고)
-- 판정: 표 2개(private.home_content, private.home_content_events)와 함수 13개가 모두 없으면 before, 모두 있으면 after.
-- 앞선 조건: 관리자 확인 함수 private.is_distribution_admin()이 있어야 적용할 수 있다.
-- 홈 글 내용은 POSTCHECK.sql(적용 뒤 전용)에서 본다.
with o(kind, present) as (
  values
    ('tbl', to_regclass('private.home_content') is not null),
    ('tbl', to_regclass('private.home_content_events') is not null),
    ('fn', to_regprocedure('private.home_content_text_ok(jsonb, integer, integer)') is not null),
    ('fn', to_regprocedure('private.home_content_int_ok(jsonb, bigint, bigint)') is not null),
    ('fn', to_regprocedure('private.home_content_date_ok(jsonb)') is not null),
    ('fn', to_regprocedure('private.home_content_check(jsonb)') is not null),
    ('fn', to_regprocedure('private.home_content_guard()') is not null),
    ('fn', to_regprocedure('private.home_content_events_guard()') is not null),
    ('fn', to_regprocedure('private.home_content_fail(text, text)') is not null),
    ('fn', to_regprocedure('private.home_content_assert_admin()') is not null),
    ('fn', to_regprocedure('private.home_content_public_json(jsonb)') is not null),
    ('fn', to_regprocedure('private.home_content_changed_keys(jsonb, jsonb)') is not null),
    ('fn', to_regprocedure('public.home_content_admin_save(jsonb, bigint, text)') is not null),
    ('fn', to_regprocedure('public.home_content_admin_overview()') is not null),
    ('fn', to_regprocedure('public.home_content_public()') is not null)
),
f as (
  select
    count(*) filter (where present) as present_n,
    count(*) as total_n,
    to_regprocedure('private.is_distribution_admin()') is not null as admin_fn
  from o
)
select jsonb_build_object(
  'state', case when present_n = 0 then 'before' when present_n = total_n then 'after' else 'partial' end,
  'ok_to_apply', present_n = 0 and admin_fn,
  'applied_ok', present_n = total_n,
  'admin_fn', admin_fn,
  'objects_present', present_n,
  'objects_total', total_n
) as j
from f;
