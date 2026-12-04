-- =====================================================================
-- 가입 필수 동의: 생성 전 거부 훅 함수 + 생성 순간 기록 + 활성화 조건 — BE-SIGNUP-CONSENT-RECORD-20261202
-- 2026-12-02 · CC-BACKEND-01 · 근거: BE-SIGNUP-CONSENT-BYPASS-OPTIONS-20261202 권고(A + B2 + D)
-- 선행: 20261204160000_member_auto_activation.sql(자동 활성화). 처음 20261202020000으로 만든 것을 묶음 C에서 운영 최신 뒤 번호로 옮김(내용 같음).
--
-- 문제: 공개 키로 Supabase Auth 가입 API를 직접 부르면 앱 서버의 필수 동의 검사를 거치지 않는다.
--
-- 바꾸는 것
--   A. public.before_user_created_signup_consent(event): Supabase "Before User Created" 훅용 함수.
--      user.user_metadata.signup_consent에 age·terms·privacy가 모두 JSON true이고 version 글자가 있어야 통과.
--      아니면 http_code 400 오류를 돌려 계정을 만들지 않는다.
--      ※ 이 migration은 함수만 만든다. 훅을 켜는 것은 대시보드(Authentication > Hooks) 설정이다.
--   B2. private.signup_consents: 계정 생성 순간(auth.users 삽입 트리거) 동의 판과 시각을 한 줄 기록.
--      회원·익명은 읽기·쓰기 불가, 고치기 불가(추가만). 계정이 지워지면 함께 지워진다.
--      가입 뒤 본인이 사용자 메타데이터를 바꿔도 이 기록은 바뀌지 않는다.
--   D. 자동 활성화('pending' → 'active')는 동의 기록이 있을 때만 한다.
--      훅이 꺼져 있거나 잘못 설정돼도 동의 없는 계정은 'pending'으로 남아 회원 기능이 없다.
--
-- 바꾸지 않는 것
--   * 기존 행(backfill 없음), 역할, 관리자 판정('approved'), 'rejected'·'suspended'.
--   * 접속 IP는 저장하지 않는다(처리방침에 적기 전).
-- =====================================================================

-- 1. 동의 판정(순수 함수): 맞으면 동의 객체, 아니면 null --------------
create or replace function private.signup_consent_from_meta(meta jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(meta) = 'object'
     and jsonb_typeof(meta -> 'signup_consent') = 'object'
     and (meta -> 'signup_consent' -> 'age') = 'true'::jsonb
     and (meta -> 'signup_consent' -> 'terms') = 'true'::jsonb
     and (meta -> 'signup_consent' -> 'privacy') = 'true'::jsonb
     and jsonb_typeof(meta -> 'signup_consent' -> 'version') = 'string'
     and char_length(btrim(meta -> 'signup_consent' ->> 'version')) between 1 and 40
    then meta -> 'signup_consent'
    else null
  end;
$$;
revoke all on function private.signup_consent_from_meta(jsonb) from public, anon, authenticated, service_role;

-- 2. 동의 기록 표(추가만) --------------------------------------------
create table private.signup_consents (
  user_id uuid primary key references auth.users (id) on delete cascade,
  version text not null check (char_length(version) between 1 and 40),
  items jsonb not null,
  consented_at timestamptz not null default now()
);
revoke all on private.signup_consents from public, anon, authenticated, service_role;

create or replace function private.signup_consents_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'signup consent records are append-only' using errcode = '42501';
end;
$$;
revoke all on function private.signup_consents_append_only() from public, anon, authenticated, service_role;

create trigger signup_consents_no_update
  before update on private.signup_consents
  for each row
  execute function private.signup_consents_append_only();

-- 3. 가입 트리거: 동의 기록 + 메일 인증과 동의가 모두 있을 때만 'active' ----
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  consent jsonb := private.signup_consent_from_meta(new.raw_user_meta_data);
begin
  if consent is not null then
    insert into private.signup_consents (user_id, version, items)
    values (
      new.id,
      btrim(consent ->> 'version'),
      jsonb_build_object('age', true, 'terms', true, 'privacy', true)
    )
    on conflict (user_id) do nothing;
  end if;

  insert into public.profiles (id, approval_status, approval_changed_at)
  values (
    new.id,
    case when new.email_confirmed_at is not null and consent is not null then 'active' else 'pending' end,
    case when new.email_confirmed_at is not null and consent is not null then now() else null end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

-- 4. 메일 인증 순간 활성화: 동의 기록이 있을 때만 -------------------------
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
     and p.created_at >= (select s.enabled_at from private.member_auto_activation s where s.id)
     and exists (select 1 from private.signup_consents c where c.user_id = new.id);
  return new;
end;
$$;
revoke all on function private.activate_member_on_email_confirm() from public, anon, authenticated;

-- 5. Before User Created 훅 함수 --------------------------------------
-- 공식 문서 권한 모양: supabase_auth_admin만 실행, 공개 역할에서는 회수. security definer는 쓰지 않는다.
create or replace function public.before_user_created_signup_consent(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if private.signup_consent_from_meta(event -> 'user' -> 'user_metadata') is not null then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error', jsonb_build_object('http_code', 400, 'message', 'signup_consent_required')
  );
end;
$$;
revoke all on function public.before_user_created_signup_consent(jsonb) from public, anon, authenticated, service_role;

grant usage on schema public to supabase_auth_admin;
grant usage on schema private to supabase_auth_admin;
grant execute on function public.before_user_created_signup_consent(jsonb) to supabase_auth_admin;
grant execute on function private.signup_consent_from_meta(jsonb) to supabase_auth_admin;
