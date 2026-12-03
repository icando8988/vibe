-- ============================================================================
-- 운영자 API 키 저장소(자동화 키트 이식 1단계)
-- 2026-12-03 · CC-BACKEND-01 · 주인님 결정: 쓰레드/인스타/블로그 자동화 키트를 사이트 안으로 이식
--   계약: handoff/workspace/.ai/results/BE-API-KEY-REGISTRY-CONTRACT-20261203-CC-BACKEND-01.md
--
-- 키트 원본(user_api_keys, 회원별 평문)을 가져오지 않는다.
--   * 운영자 키 provider당 한 행. 값은 서버가 AES-256-GCM(DISTRIBUTION_TOKEN_KEY)으로 암호화한 봉투만 저장한다.
--   * 표 직접 접근은 모두 막는다(anon, authenticated, service_role 포함). service_role 전용 security definer 함수로만.
--   * 화면용 목록 함수는 암호문을 돌려주지 않는다. 서버 내부 읽기 함수만 봉투를 돌려준다.
--   * 저장과 삭제는 audit_events에 provider와 동작만 남긴다(값 없음).
-- 되돌리기: drop function 다섯 개, drop table public.distribution_operator_api_keys.
-- ============================================================================

create table public.distribution_operator_api_keys (
  provider text primary key
    check (provider in ('openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret')),
  key_version integer not null check (key_version between 1 and 32767),
  aad_version integer not null check (aad_version = 1),
  ciphertext text not null check (length(ciphertext) between 4 and 8192),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  auth_tag text not null check (auth_tag ~ '^[A-Za-z0-9+/]{22}==$'),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now()
);

alter table public.distribution_operator_api_keys enable row level security;
revoke all on table public.distribution_operator_api_keys from public, anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 1) 저장(새로 넣거나 덮어쓰기)
-- ----------------------------------------------------------------------------
create or replace function public.distribution_save_operator_api_key(
  p_actor_id uuid,
  p_provider text,
  p_key_version integer,
  p_aad_version integer,
  p_ciphertext text,
  p_nonce text,
  p_auth_tag text
)
returns table (provider text, created_at timestamptz, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existed boolean;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select exists (select 1 from public.distribution_operator_api_keys k where k.provider = p_provider) into v_existed;

  insert into public.distribution_operator_api_keys as k
    (provider, key_version, aad_version, ciphertext, nonce, auth_tag, created_by, updated_by)
  values (p_provider, p_key_version, p_aad_version, p_ciphertext, p_nonce, p_auth_tag, p_actor_id, p_actor_id)
  on conflict on constraint distribution_operator_api_keys_pkey do update
    set key_version = excluded.key_version,
        aad_version = excluded.aad_version,
        ciphertext = excluded.ciphertext,
        nonce = excluded.nonce,
        auth_tag = excluded.auth_tag,
        updated_by = excluded.updated_by,
        updated_at = now();

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', case when v_existed then 'operator_api_key.replace' else 'operator_api_key.create' end,
          'operator_api_key', p_provider, null);

  return query
    select k.provider, k.created_at, k.updated_at
    from public.distribution_operator_api_keys k
    where k.provider = p_provider;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2) 삭제(없으면 false)
-- ----------------------------------------------------------------------------
create or replace function public.distribution_delete_operator_api_key(p_actor_id uuid, p_provider text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  delete from public.distribution_operator_api_keys k where k.provider = p_provider;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'operator_api_key.delete', 'operator_api_key', p_provider, null);
  end if;
  return v_count > 0;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3) 화면용 상태 목록(암호문 없음)
-- ----------------------------------------------------------------------------
create or replace function public.distribution_list_operator_api_keys(p_actor_id uuid)
returns table (provider text, created_at timestamptz, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return query
    select k.provider, k.created_at, k.updated_at
    from public.distribution_operator_api_keys k
    order by k.provider;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4) 서버 내부 읽기(봉투 포함). service_role 전용. 앱은 관리자 확인을 마친 흐름(OAuth, 글 생성)의 설정 판정 시점에서만 부른다.
--    채널 credential 서버 읽기(distribution_read_channel_credential)와 같은 서버 내부 경계.
-- ----------------------------------------------------------------------------
create or replace function public.distribution_read_operator_api_keys()
returns table (provider text, key_version integer, aad_version integer, ciphertext text, nonce text, auth_tag text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
    select k.provider, k.key_version, k.aad_version, k.ciphertext, k.nonce, k.auth_tag
    from public.distribution_operator_api_keys k
    order by k.provider;
end;
$$;

revoke all on function public.distribution_save_operator_api_key(uuid, text, integer, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.distribution_delete_operator_api_key(uuid, text) from public, anon, authenticated;
revoke all on function public.distribution_list_operator_api_keys(uuid) from public, anon, authenticated;
revoke all on function public.distribution_read_operator_api_keys() from public, anon, authenticated;
grant execute on function public.distribution_save_operator_api_key(uuid, text, integer, integer, text, text, text) to service_role;
grant execute on function public.distribution_delete_operator_api_key(uuid, text) to service_role;
grant execute on function public.distribution_list_operator_api_keys(uuid) to service_role;
grant execute on function public.distribution_read_operator_api_keys() to service_role;
