-- HOME-CONTENT ROLLBACK(한 트랜잭션). 20261211160000이 더한 표 2개와 함수 13개를 지운다. 다른 표·함수는 건드리지 않는다.
-- 지워지는 것: 관리자가 저장한 홈 글·숫자와 저장 감사 기록. 필요하면 먼저 POSTCHECK와 아래 백업 줄로 내용을 남긴다:
--   select content, version, updated_at from private.home_content;
-- 앱은 되돌리지 않아도 된다: 홈은 공개 함수가 없으면 지금 홈과 같은 기본값으로 그리고, 관리자 화면은 "불러오지 못함"이 된다.
-- 적용한 판(PRECHECK state=after)이 아니면 멈춘다.
begin;
do $guard$
begin
  if to_regclass('private.home_content') is null
     or to_regclass('private.home_content_events') is null
     or to_regprocedure('public.home_content_admin_save(jsonb, bigint, text)') is null
     or to_regprocedure('public.home_content_admin_overview()') is null
     or to_regprocedure('public.home_content_public()') is null
     or to_regprocedure('private.home_content_check(jsonb)') is null then
    raise exception 'HOME-CONTENT ROLLBACK: 적용한 판이 아닙니다(PRECHECK state 확인)';
  end if;
end $guard$;

drop function public.home_content_public();
drop function public.home_content_admin_overview();
drop function public.home_content_admin_save(jsonb, bigint, text);
drop table private.home_content_events;
drop table private.home_content;
drop function private.home_content_guard();
drop function private.home_content_events_guard();
drop function private.home_content_changed_keys(jsonb, jsonb);
drop function private.home_content_public_json(jsonb);
drop function private.home_content_assert_admin();
drop function private.home_content_fail(text, text);
drop function private.home_content_check(jsonb);
drop function private.home_content_date_ok(jsonb);
drop function private.home_content_int_ok(jsonb, bigint, bigint);
drop function private.home_content_text_ok(jsonb, integer, integer);

commit;
