-- =====================================================================
-- 일반 회원 자동 활성화(이메일 인증 뒤, 운영자 승인 없음) — BE-AUTO-SIGNUP-ACTIVATION-20261202
-- 묶음 C(2026-12-04): 처음 20261202010000으로 만든 것을 운영 최신 뒤 번호로 옮김(내용 같음).
-- 2026-12-02 · CC-BACKEND-01 · 주인님 결정 "그냥 자동 가입처리해"(12-02)
--
-- 바꾸는 것
--   * profiles.approval_status에 'active'(일반 회원 활성)를 더한다.
--     'approved'의 뜻은 그대로 둔다: 관리자 함수(private.is_distribution_admin, distribution_assert_admin_actor,
--     확장 토큰, Threads·Instagram 작업자, dev_docs)는 지금처럼 admin 역할 AND 'approved'만 인정한다.
--     그래서 'active' 회원에게 admin 역할이 붙어도 관리자 승인('approved')을 따로 받기 전에는 관리자 기능을 못 쓴다.
--   * 새 가입: auth.users에 행이 생길 때 메일이 이미 확인돼 있으면 'active', 아니면 지금처럼 'pending'.
--   * 메일 인증: auth.users.email_confirmed_at이 비어 있다가 채워지면 'pending' → 'active'.
--     단 이 migration 적용 시각 이후에 만들어진 프로필만 바꾼다(기존 승인 대기 사용자는 그대로 둔다).
--   * private.is_approved_member(): 'approved' 또는 'active'면 참(회원 기능 판정. 지금 RLS에서는 쓰지 않음).
--
-- 바꾸지 않는 것
--   * 'rejected'·'suspended'는 건드리지 않는다. 역할(role_assignments)은 만들지도 바꾸지도 않는다.
--   * 기존 행을 일괄로 바꾸지 않는다(backfill 없음). 회원이 자기 승인 상태를 바꾸는 권한은 여전히 없다.
--   * 이메일 미인증 차단은 Supabase Auth "Confirm email" 설정이 켜져 있어야 성립한다
--     (꺼 두면 GoTrue가 가입 즉시 email_confirmed_at을 채워 바로 'active'가 된다).
-- =====================================================================

-- 1. 상태 값 'active' 추가 ---------------------------------------------
alter table public.profiles drop constraint profiles_approval_status_check;
alter table public.profiles add constraint profiles_approval_status_check
  check (approval_status in ('pending', 'active', 'approved', 'rejected', 'suspended'));

-- 2. 자동 활성화 기준 시각(한 행) -------------------------------------
create table private.member_auto_activation (
  id boolean primary key default true check (id),
  enabled_at timestamptz not null default now()
);
insert into private.member_auto_activation (id) values (true);
revoke all on private.member_auto_activation from public, anon, authenticated;

-- 3. 새 가입 프로필: 메일이 이미 확인된 가입만 'active' -----------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, approval_status, approval_changed_at)
  values (
    new.id,
    case when new.email_confirmed_at is not null then 'active' else 'pending' end,
    case when new.email_confirmed_at is not null then now() else null end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

-- 4. 메일 인증 순간: 기준 시각 이후 프로필의 'pending'만 'active' -------
create or replace function private.activate_member_on_email_confirm()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles p
     set approval_status = 'active',
         approval_changed_at = now(),
         approval_changed_by = null
   where p.id = new.id
     and p.approval_status = 'pending'
     and p.created_at >= (select s.enabled_at from private.member_auto_activation s where s.id);
  return new;
end;
$$;
revoke all on function private.activate_member_on_email_confirm() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_confirmed on auth.users;
create trigger on_auth_user_email_confirmed
  after update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function private.activate_member_on_email_confirm();

-- 5. 회원 기능 판정: 'approved' 또는 'active' -------------------------
create or replace function private.is_approved_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.approval_status in ('approved', 'active')
  );
$$;
revoke all on function private.is_approved_member() from public, anon, authenticated;
grant execute on function private.is_approved_member() to authenticated;
