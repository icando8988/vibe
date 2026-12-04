-- =====================================================================
-- 가입 필수 동의: 서버 발급 일회용 동의 근거 + 생성 전 거부 훅 + 생성 순간 기록 + 활성화 조건
-- BE-SIGNUP-CONSENT-RECORD-20261202 → 묶음 C R3(2026-12-04, Claude-IT12master msg_23ab2a70acc2) · CC-BACKEND-01
-- 선행: 20261204160000_member_auto_activation.sql(자동 활성화). 처음 20261202020000으로 만든 것을 묶음 C에서 운영 최신 뒤 번호로 옮김.
--
-- 문제: 공개 키로 Supabase Auth 가입 API를 직접 부르면 앱 서버의 필수 동의 검사를 거치지 않는다.
--   R2는 가입 메타데이터의 고정 동의 표시값만 믿어서, 그 값을 그대로 넣은 직접 가입이 통과했다(R3에서 막음).
--
-- 바꾸는 것
--   1. private.signup_consent_tokens: 서버가 동의 세 칸을 검사한 뒤 발급하는 일회용 동의 근거.
--      근거 원문은 저장하지 않고 sha256 해시만 둔다. 이메일도 정규화(trim+소문자) 뒤 sha256 해시만.
--      동의 판·발급 시각·만료(15분)·사용 시각·연결된 회원을 함께 둔다. 회원·익명·service_role 모두 직접 접근 불가.
--   2. public.issue_signup_consent(token_hash, email, version): 발급. service_role(서버 키)만 실행.
--      판이 현재 판(private.signup_consent_version())과 다르면 거절.
--   3. public.before_user_created_signup_consent(event): Supabase "Before User Created" 훅용 함수.
--      user_metadata.signup_consent_token의 근거가 있고·안 썼고·안 지났고·판이 맞고·이메일이 같을 때만 그 자리에서 사용 처리하고 통과.
--      아니면 http_code 400 오류로 계정을 만들지 않는다. 같은 근거는 한 번만 통과한다.
--      ※ 이 migration은 함수만 만든다. 훅을 켜는 것은 대시보드(Authentication > Hooks) 설정이다.
--   4. 가입 트리거(auth.users 삽입): 훅이 방금 사용 처리한 근거(같은 근거·같은 이메일·15분 안·아직 연결 안 됨)를 이 회원에 연결하고,
--      그때만 동의 기록(private.signup_consents, 추가만)을 남긴다. 표시값은 보지 않는다.
--   5. 자동 활성화('pending' → 'active')는 이 회원에 연결된 사용된 근거가 있을 때만 한다.
--      훅이 꺼져 있으면 근거가 사용 처리되지 않으므로 모든 새 가입이 'pending'으로 남는다(관리자 승인으로만 회원 기능).
--
-- 바꾸지 않는 것
--   * 기존 행(backfill 없음), 역할, 관리자 판정('approved'), 'rejected'·'suspended'.
--   * 접속 IP는 저장하지 않는다(처리방침에 적기 전).
-- =====================================================================

-- 1. 현재 동의 판과 해시(순수 함수) ------------------------------------
-- 판을 바꿀 때는 이 함수와 앱 SIGNUP_CONSENT_VERSION을 같은 배포에서 바꾼다(다르면 발급이 거절돼 가입이 '잠시 뒤 다시' 안내로 멈춘다).
create or replace function private.signup_consent_version()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'draft-20261204'::text;
$$;
revoke all on function private.signup_consent_version() from public, anon, authenticated, service_role;

create or replace function private.signup_consent_hash(v text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select encode(pg_catalog.sha256(pg_catalog.convert_to(v, 'UTF8')), 'hex');
$$;
revoke all on function private.signup_consent_hash(text) from public, anon, authenticated, service_role;

-- 2. 일회용 동의 근거 표 ----------------------------------------------
create table private.signup_consent_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  version text not null check (char_length(version) between 1 and 40),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  user_id uuid unique references auth.users (id) on delete cascade,
  check (expires_at > issued_at and expires_at <= issued_at + interval '30 minutes'),
  check (consumed_at is null or consumed_at >= issued_at),
  check (user_id is null or consumed_at is not null)
);
revoke all on private.signup_consent_tokens from public, anon, authenticated, service_role;
create index signup_consent_tokens_expires_idx on private.signup_consent_tokens (expires_at) where consumed_at is null;

-- 3. 발급(서버 키 전용) ----------------------------------------------
-- 근거 원문은 앱 서버가 만들고(무작위 32바이트) 해시만 넘긴다. 반환값은 만료 시각.
create or replace function public.issue_signup_consent(p_token_hash text, p_email text, p_version text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  e text := lower(btrim(p_email));
  exp timestamptz := now() + interval '15 minutes';
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signup consent: invalid token hash' using errcode = '22023';
  end if;
  if e is null or char_length(e) not between 3 and 254 or position('@' in e) < 2 then
    raise exception 'signup consent: invalid email' using errcode = '22023';
  end if;
  if p_version is distinct from private.signup_consent_version() then
    raise exception 'signup consent: version mismatch' using errcode = '22023';
  end if;
  -- 쓰지 않고 지난 근거는 하루 뒤 정리한다(회원에 연결된 근거는 남는다).
  delete from private.signup_consent_tokens where consumed_at is null and expires_at < now() - interval '1 day';
  insert into private.signup_consent_tokens (token_hash, email_hash, version, expires_at)
  values (p_token_hash, private.signup_consent_hash(e), p_version, exp);
  return exp;
end;
$$;
revoke all on function public.issue_signup_consent(text, text, text) from public, anon, authenticated;
grant execute on function public.issue_signup_consent(text, text, text) to service_role;

-- 4. 사용 처리(훅 전용) ----------------------------------------------
create or replace function private.consume_signup_consent(p_token text, p_email text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43,128}$' or p_email is null then
    return false;
  end if;
  update private.signup_consent_tokens t
     set consumed_at = now()
   where t.token_hash = private.signup_consent_hash(p_token)
     and t.consumed_at is null
     and t.expires_at > now()
     and t.version = private.signup_consent_version()
     and t.email_hash = private.signup_consent_hash(lower(btrim(p_email)));
  return found;
end;
$$;
revoke all on function private.consume_signup_consent(text, text) from public, anon, authenticated, service_role;

-- 5. 동의 기록 표(추가만) --------------------------------------------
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

-- 6. 가입 트리거: 사용된 근거 연결 + 동의 기록 + 메일 인증과 근거가 모두 있을 때만 'active' ----
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tok text := case when jsonb_typeof(new.raw_user_meta_data) = 'object' then new.raw_user_meta_data ->> 'signup_consent_token' end;
  linked_version text;
begin
  if tok is not null and tok ~ '^[A-Za-z0-9_-]{43,128}$' and new.email is not null then
    update private.signup_consent_tokens t
       set user_id = new.id
     where t.token_hash = private.signup_consent_hash(tok)
       and t.consumed_at is not null
       and t.consumed_at > now() - interval '15 minutes'
       and t.user_id is null
       and t.version = private.signup_consent_version()
       and t.email_hash = private.signup_consent_hash(lower(btrim(new.email)))
    returning t.version into linked_version;
  end if;

  if linked_version is not null then
    insert into private.signup_consents (user_id, version, items)
    values (new.id, linked_version, jsonb_build_object('age', true, 'terms', true, 'privacy', true))
    on conflict (user_id) do nothing;
  end if;

  insert into public.profiles (id, approval_status, approval_changed_at)
  values (
    new.id,
    case when new.email_confirmed_at is not null and linked_version is not null then 'active' else 'pending' end,
    case when new.email_confirmed_at is not null and linked_version is not null then now() else null end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

-- 7. 메일 인증 순간 활성화: 이 회원에 연결된 사용된 근거가 있을 때만 ------------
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
     and exists (
       select 1 from private.signup_consent_tokens t
        where t.user_id = new.id and t.consumed_at is not null
     );
  return new;
end;
$$;
revoke all on function private.activate_member_on_email_confirm() from public, anon, authenticated;

-- 8. Before User Created 훅 함수 --------------------------------------
-- 공식 문서 권한 모양: supabase_auth_admin만 실행, 공개 역할에서는 회수. 이 함수는 security definer가 아니고,
-- 근거 사용 처리는 supabase_auth_admin에게만 실행 권한을 준 private.consume_signup_consent가 한다.
create or replace function public.before_user_created_signup_consent(event jsonb)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
declare
  meta jsonb := event -> 'user' -> 'user_metadata';
begin
  if jsonb_typeof(meta) = 'object'
     and jsonb_typeof(meta -> 'signup_consent_token') = 'string'
     and jsonb_typeof(event -> 'user' -> 'email') = 'string'
     and private.consume_signup_consent(meta ->> 'signup_consent_token', event -> 'user' ->> 'email') then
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
grant execute on function private.consume_signup_consent(text, text) to supabase_auth_admin;
