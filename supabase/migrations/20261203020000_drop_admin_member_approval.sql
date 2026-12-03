-- ============================================================================
-- 관리자 권한 승인 기능 제거
-- 2026-12-03 · CC-BACKEND-01 · 주인님 결정: "/admin/roles 이 기능은 필요 없어"
--   (관리자는 개발 중이라 두 계정이고, 나중에 한 명으로 정리한다)
--
-- 지우는 것: 20261203010000_admin_member_approval.sql이 만든 함수 두 개
--   public.admin_decide_role_request(uuid, uuid, text, text, text)
--   public.admin_list_role_requests(uuid)
-- 지우지 않는 것
--   표, 열, 정책, 데이터. 이미 남은 audit_events 기록(action 'admin_role.*')은 감사 보존 계약에 따라 그대로 둔다.
--   기존 migration 파일은 고치지 않는다(forward only).
--   일반 회원 가입·자동 활성 흐름과는 관계없다.
--
-- 되돌리기: 20261203010000_admin_member_approval.sql의 함수 정의와 권한 부여를 새 migration으로 다시 실행한다.
-- ============================================================================

drop function if exists public.admin_decide_role_request(uuid, uuid, text, text, text);
drop function if exists public.admin_list_role_requests(uuid);
