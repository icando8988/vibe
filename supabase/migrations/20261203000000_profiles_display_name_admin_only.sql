-- ============================================================================
-- 표시 이름(display_name) 수정을 승인된 관리자 본인으로 좁힌다
-- 2026-12-03 · CC-BACKEND-01 · Master msg_eca9cbf61d61(Design 정책 15번 검토 후속)
--
-- 바꾸기 전(20261116000000_initial_foundation.sql)
--   grant update (display_name) on public.profiles to authenticated;   -- 열 권한
--   policy profiles_self_update: update to authenticated using/with check (id = auth.uid())
--   → 로그인한 계정이면 누구나 공개 키와 자기 세션으로 Data API(PATCH /rest/v1/profiles)를
--     불러 자기 표시 이름을 바꿀 수 있다. 회원 가입 공개 뒤에는 일반 회원도 해당된다.
--   주인님 결정(12-02): 가입 때 표시 이름(닉네임)은 받지 않는다. 표시 이름을 쓰는 화면은
--   관리자 프로필(/admin/profile)뿐이다.
--
-- 바꾼 뒤
--   본인 행이면서 승인된 관리자(private.is_distribution_admin())일 때만 수정할 수 있다.
--   관리자 프로필 화면은 그대로 동작한다(세션 client로 자기 행을 고침).
--   일반 회원, 승인 대기 관리자, 익명은 0행(정책에 걸려 조용히 아무것도 안 바뀜)이다.
--
-- 바꾸지 않는 것
--   열 권한(update (display_name))은 둔다. 관리자 화면이 같은 경로를 쓰기 때문이다.
--   다른 열(approval_status 등)은 여전히 열 권한이 없어 거부된다.
--   기존 migration은 고치지 않는다(forward only).
--
-- 되돌리기: 아래 정책을 지우고 이전 정책(id = auth.uid())을 다시 만든다.
-- ============================================================================

drop policy if exists profiles_self_update on public.profiles;

create policy profiles_admin_self_update on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select private.is_distribution_admin()))
  with check (id = (select auth.uid()) and (select private.is_distribution_admin()));

comment on policy profiles_admin_self_update on public.profiles is
  '표시 이름 수정은 승인된 관리자 본인만(2026-12-03). 열 권한은 display_name 하나.';
