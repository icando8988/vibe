-- =====================================================================
-- 계정별 API 키·채널 연결 통합 저장(Claude-back, 2026-12-12, BE-MEMBER-CHANNEL-ACCOUNTS)
-- 근거: 주인님 지시 "각각의 채널에서 API키를 등록하면 사용자별로 그 API키와 연동채널 값을 DB에 저장하고 공유할수 있도록 해"
--       + "내 채널프로그램안에서만 연동이지 당연히" + "1~7승인"(12-12). Codex-master msg_e8c3d581a3ea·msg_04927752cf5f.
-- 키트 원본(WP_Blogger_Auto_Kit 등)의 user_api_keys(회원별 키)·member_platform_accounts(회원별 공용 채널 연결, "다른 프로그램도 다시 묻지 않고 씀")를
-- 사이트 방식으로 되살린다: 비밀값은 앱이 DISTRIBUTION_TOKEN_KEY 키링으로 만든 AES-256-GCM 봉투(암호문·nonce·tag)만 저장, 평문 0.
--
-- 하는 일
--  1) public.member_api_keys(owner_id, provider): 계정별 API 키 봉투. 앱은 계정 키 → 운영자 공용 키(distribution_operator_api_keys) → 서버 환경값 순으로 읽는다.
--  2) public.member_channel_accounts: 계정별 채널 연결(쓰레드·인스타·네이버블로그·티스토리·워드프레스·구글 블로거) — 비밀 아닌 값만
--     (외부 계정 번호·이름·settings jsonb: 사이트 주소·블로그 주소·블로그 번호·기본 분류 등). 같은 계정의 모든 채널 프로그램이 이 표를 읽는다.
--  3) public.member_channel_account_secrets(account_id): 그 연결의 비밀값 봉투(토큰·응용 비밀번호 JSON을 앱이 암호화).
--  공유 범위: 같은 계정(owner_id) 안에서만. 다른 계정의 행은 어떤 함수로도 보이지 않는다(위임 없음, 주인님 결정).
--  권한: 세 표 모두 RLS 켜고 정책 없음 + 표 권한 전부 회수. service_role 전용 security definer 함수로만, 행위자는 승인된 관리자이며 owner = 행위자.
--  감사: 저장·삭제·다시 연결 표시는 audit_events(값 없이).
--
-- 되돌리기(저장한 계정별 키·연결은 사라짐, 운영자 공용 키·기존 키트 표는 그대로):
-- drop function public.member_channel_account_delete(uuid, uuid);
-- drop function public.member_channel_account_mark_reconnect(uuid, uuid, text);
-- drop function public.member_channel_account_update(uuid, uuid, text, jsonb, boolean);
-- drop function public.member_channel_account_read_secret(uuid, uuid);
-- drop function public.member_channel_account_list(uuid, text);
-- drop function public.member_channel_account_save(uuid, text, text, text, jsonb, text[], timestamptz, text, text, integer, integer, text, text, text);
-- drop function public.member_api_key_read(uuid, text);
-- drop function public.member_api_key_list(uuid);
-- drop function public.member_api_key_delete(uuid, text);
-- drop function public.member_api_key_save(uuid, text, integer, integer, text, text, text);
-- drop function private.member_channel_settings_valid(jsonb);
-- drop function private.member_channel_account_json(public.member_channel_accounts);
-- drop table public.member_channel_account_secrets; drop table public.member_channel_accounts; drop table public.member_api_keys;
-- drop function private.member_channel_known(text); drop function private.member_api_key_provider_known(text);
-- =====================================================================

-- 받는 provider·채널 목록(넓힐 때는 이 두 함수만 create or replace)
create or replace function private.member_api_key_provider_known(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p in (
    'openai_api_key', 'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key',
    'pixabay_api_key', 'pexels_api_key',
    'threads_app_id', 'threads_app_secret', 'facebook_app_id', 'facebook_app_secret', 'instagram_unified_config_id',
    'google_client_id', 'google_client_secret'
  );
$$;

create or replace function private.member_channel_known(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress', 'blogger');
$$;

-- 비밀 아닌 설정값만: 객체, 8KB 이하, 비밀처럼 보이는 키 이름 금지(토큰·비밀번호·시크릿은 봉투로만)
create or replace function private.member_channel_settings_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and jsonb_typeof(p) = 'object' and octet_length(p::text) <= 8192
     and not exists (select 1 from jsonb_object_keys(p) k
                     where k !~ '^[a-z][a-z0-9_]{0,63}$' or k ~ '(token|password|secret|api_key|credential)');
$$;

-- ---------------------------------------------------------------------
-- 1) 계정별 API 키
-- ---------------------------------------------------------------------
create table public.member_api_keys (
  owner_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (private.member_api_key_provider_known(provider)),
  key_version integer not null check (key_version between 1 and 32767),
  aad_version smallint not null check (aad_version = 1),
  ciphertext text not null check (char_length(ciphertext) between 16 and 12000 and char_length(ciphertext) % 4 = 0 and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  auth_tag text not null check (auth_tag ~ '^[A-Za-z0-9+/]{22}==$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, provider)
);

-- ---------------------------------------------------------------------
-- 2) 계정별 채널 연결(비밀 아닌 값) + 3) 비밀값 봉투
-- ---------------------------------------------------------------------
create table public.member_channel_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (private.member_channel_known(channel)),
  external_id text not null check (external_id ~ '^[A-Za-z0-9_.:@/+-]{1,200}$'),
  label text check (label is null or (char_length(label) between 1 and 200 and label !~ '[[:cntrl:]]')),
  settings jsonb not null default '{}'::jsonb check (private.member_channel_settings_valid(settings)),
  granted_scopes text[] not null default '{}' check (cardinality(granted_scopes) <= 30),
  token_expires_at timestamptz,
  app_ref text check (app_ref is null or char_length(app_ref) <= 200),
  connected_via text check (connected_via is null or connected_via ~ '^[a-z0-9_-]{1,40}$'),
  is_default boolean not null default true,
  needs_reconnect boolean not null default false,
  reconnect_reason text check (reconnect_reason is null or reconnect_reason ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint member_channel_accounts_unique unique (owner_id, channel, external_id)
);
create index member_channel_accounts_owner_idx on public.member_channel_accounts (owner_id, channel);
-- 채널마다 기본 연결은 하나
create unique index member_channel_accounts_one_default on public.member_channel_accounts (owner_id, channel) where is_default;

create table public.member_channel_account_secrets (
  account_id uuid primary key references public.member_channel_accounts (id) on delete cascade,
  key_version integer not null check (key_version between 1 and 32767),
  aad_version smallint not null check (aad_version = 1),
  ciphertext text not null check (char_length(ciphertext) between 16 and 12000 and char_length(ciphertext) % 4 = 0 and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  auth_tag text not null check (auth_tag ~ '^[A-Za-z0-9+/]{22}==$'),
  updated_at timestamptz not null default now()
);

alter table public.member_api_keys enable row level security;
alter table public.member_channel_accounts enable row level security;
alter table public.member_channel_account_secrets enable row level security;
revoke all on table public.member_api_keys from public, anon, authenticated, service_role;
revoke all on table public.member_channel_accounts from public, anon, authenticated, service_role;
revoke all on table public.member_channel_account_secrets from public, anon, authenticated, service_role;

-- 화면용 JSON(비밀 없음)
create or replace function private.member_channel_account_json(a public.member_channel_accounts)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id, 'channel', a.channel, 'external_id', a.external_id, 'label', a.label, 'settings', a.settings,
    'granted_scopes', to_jsonb(a.granted_scopes), 'token_expires_at', a.token_expires_at, 'app_ref', a.app_ref,
    'connected_via', a.connected_via, 'is_default', a.is_default, 'needs_reconnect', a.needs_reconnect,
    'reconnect_reason', a.reconnect_reason,
    'has_secret', exists (select 1 from public.member_channel_account_secrets s where s.account_id = a.id),
    'created_at', a.created_at, 'updated_at', a.updated_at);
$$;

-- ---------------------------------------------------------------------
-- API 키 함수(행위자 = 승인 관리자 = 소유자)
-- ---------------------------------------------------------------------
create or replace function public.member_api_key_save(
  p_actor_id uuid, p_provider text, p_key_version integer, p_aad_version integer, p_ciphertext text, p_nonce text, p_auth_tag text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existed boolean;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if not private.member_api_key_provider_known(p_provider) then
    raise exception 'unknown provider' using errcode = 'invalid_parameter_value';
  end if;
  perform public.distribution_connection_check_envelope(p_key_version, p_aad_version, p_ciphertext, p_nonce, p_auth_tag);
  select exists (select 1 from public.member_api_keys k where k.owner_id = p_actor_id and k.provider = p_provider) into v_existed;
  insert into public.member_api_keys as k (owner_id, provider, key_version, aad_version, ciphertext, nonce, auth_tag)
  values (p_actor_id, p_provider, p_key_version, p_aad_version, p_ciphertext, p_nonce, p_auth_tag)
  on conflict (owner_id, provider) do update
    set key_version = excluded.key_version, aad_version = excluded.aad_version, ciphertext = excluded.ciphertext,
        nonce = excluded.nonce, auth_tag = excluded.auth_tag, updated_at = now();
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', case when v_existed then 'member_api_key.replace' else 'member_api_key.create' end,
          'member_api_key', p_provider, null);
  return (select jsonb_build_object('provider', k.provider, 'created_at', k.created_at, 'updated_at', k.updated_at)
          from public.member_api_keys k where k.owner_id = p_actor_id and k.provider = p_provider);
end;
$$;

create or replace function public.member_api_key_delete(p_actor_id uuid, p_provider text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  delete from public.member_api_keys k where k.owner_id = p_actor_id and k.provider = p_provider;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'member_api_key.delete', 'member_api_key', p_provider, null);
  end if;
  return v_n > 0;
end;
$$;

create or replace function public.member_api_key_list(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return coalesce((select jsonb_agg(jsonb_build_object('provider', k.provider, 'created_at', k.created_at, 'updated_at', k.updated_at)
                                    order by k.provider)
                   from public.member_api_keys k where k.owner_id = p_actor_id), '[]'::jsonb);
end;
$$;

-- 봉투 읽기(서버가 복호화). 소유자 본인 것만, 관리자 확인. 없으면 null.
create or replace function public.member_api_key_read(p_owner_id uuid, p_provider text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_owner_id);
  return (select jsonb_build_object('provider', k.provider, 'key_version', k.key_version, 'aad_version', k.aad_version,
                                    'ciphertext', k.ciphertext, 'nonce', k.nonce, 'auth_tag', k.auth_tag)
          from public.member_api_keys k where k.owner_id = p_owner_id and k.provider = p_provider);
end;
$$;

-- ---------------------------------------------------------------------
-- 채널 연결 함수
-- ---------------------------------------------------------------------
-- 저장(같은 계정·채널·외부 번호면 갱신). 비밀 봉투는 함께 주면 바꾸고, null이면 그대로 둔다.
-- p_make_default: 채널의 기본 연결로(다른 기본은 내림). 처음 연결이면 항상 기본.
create or replace function public.member_channel_account_save(
  p_actor_id uuid, p_channel text, p_external_id text, p_label text, p_settings jsonb, p_scopes text[],
  p_token_expires_at timestamptz, p_app_ref text, p_connected_via text,
  p_key_version integer, p_aad_version integer, p_ciphertext text, p_nonce text, p_auth_tag text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.member_channel_accounts%rowtype;
  v_existed boolean;
  v_first boolean;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if not private.member_channel_known(p_channel) or p_external_id is null
     or not private.member_channel_settings_valid(coalesce(p_settings, '{}'::jsonb)) then
    raise exception 'invalid channel account input' using errcode = 'invalid_parameter_value';
  end if;
  if p_ciphertext is not null then
    perform public.distribution_connection_check_envelope(p_key_version, p_aad_version, p_ciphertext, p_nonce, p_auth_tag);
  end if;
  select exists (select 1 from public.member_channel_accounts a where a.owner_id = p_actor_id and a.channel = p_channel and a.external_id = p_external_id)
    into v_existed;
  select not exists (select 1 from public.member_channel_accounts a where a.owner_id = p_actor_id and a.channel = p_channel and a.is_default)
    into v_first;
  insert into public.member_channel_accounts as a
    (owner_id, channel, external_id, label, settings, granted_scopes, token_expires_at, app_ref, connected_via, is_default)
  values (p_actor_id, p_channel, p_external_id, p_label, coalesce(p_settings, '{}'::jsonb), coalesce(p_scopes, '{}'),
          p_token_expires_at, p_app_ref, p_connected_via, v_first)
  on conflict on constraint member_channel_accounts_unique do update
    set label = excluded.label, settings = excluded.settings, granted_scopes = excluded.granted_scopes,
        token_expires_at = excluded.token_expires_at, app_ref = excluded.app_ref, connected_via = excluded.connected_via,
        needs_reconnect = false, reconnect_reason = null, updated_at = now()
  returning * into v_row;
  if p_ciphertext is not null then
    insert into public.member_channel_account_secrets as s (account_id, key_version, aad_version, ciphertext, nonce, auth_tag)
    values (v_row.id, p_key_version, p_aad_version, p_ciphertext, p_nonce, p_auth_tag)
    on conflict (account_id) do update
      set key_version = excluded.key_version, aad_version = excluded.aad_version, ciphertext = excluded.ciphertext,
          nonce = excluded.nonce, auth_tag = excluded.auth_tag, updated_at = now();
  end if;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', case when v_existed then 'member_channel_account.update' else 'member_channel_account.create' end,
          'member_channel_account', v_row.id::text, jsonb_build_object('channel', p_channel, 'secret', p_ciphertext is not null));
  return private.member_channel_account_json(v_row);
end;
$$;

create or replace function public.member_channel_account_list(p_actor_id uuid, p_channel text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return coalesce((select jsonb_agg(private.member_channel_account_json(a) order by a.channel, a.is_default desc, a.created_at)
                   from public.member_channel_accounts a
                   where a.owner_id = p_actor_id and (p_channel is null or a.channel = p_channel)), '[]'::jsonb);
end;
$$;

-- 비밀 봉투 읽기(서버가 복호화). 소유자 본인 연결만. 없으면 null.
create or replace function public.member_channel_account_read_secret(p_owner_id uuid, p_account_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_owner_id);
  return (select jsonb_build_object('account', private.member_channel_account_json(a), 'key_version', s.key_version,
                                    'aad_version', s.aad_version, 'ciphertext', s.ciphertext, 'nonce', s.nonce, 'auth_tag', s.auth_tag)
          from public.member_channel_accounts a
          join public.member_channel_account_secrets s on s.account_id = a.id
          where a.id = p_account_id and a.owner_id = p_owner_id);
end;
$$;

-- 이름·설정 바꾸기, 기본 연결로 정하기(비밀은 save로만)
create or replace function public.member_channel_account_update(
  p_actor_id uuid, p_account_id uuid, p_label text, p_settings jsonb, p_make_default boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.member_channel_accounts%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_row from public.member_channel_accounts a where a.id = p_account_id and a.owner_id = p_actor_id for update;
  if not found then
    return null;
  end if;
  if p_settings is not null and not private.member_channel_settings_valid(p_settings) then
    raise exception 'invalid settings' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(p_make_default, false) and not v_row.is_default then
    update public.member_channel_accounts a set is_default = false, updated_at = now()
     where a.owner_id = p_actor_id and a.channel = v_row.channel and a.is_default;
  end if;
  update public.member_channel_accounts a
     set label = coalesce(p_label, a.label), settings = coalesce(p_settings, a.settings),
         is_default = a.is_default or coalesce(p_make_default, false), updated_at = now()
   where a.id = p_account_id
  returning * into v_row;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'member_channel_account.update', 'member_channel_account', p_account_id::text,
          jsonb_build_object('channel', v_row.channel, 'make_default', coalesce(p_make_default, false)));
  return private.member_channel_account_json(v_row);
end;
$$;

create or replace function public.member_channel_account_mark_reconnect(p_actor_id uuid, p_account_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_reason is null or p_reason !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid reason' using errcode = 'invalid_parameter_value';
  end if;
  update public.member_channel_accounts a set needs_reconnect = true, reconnect_reason = p_reason, updated_at = now()
   where a.id = p_account_id and a.owner_id = p_actor_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'member_channel_account.reconnect', 'member_channel_account', p_account_id::text, jsonb_build_object('reason', p_reason));
  end if;
  return v_n > 0;
end;
$$;

-- 연결 끊기: 행과 비밀 봉투를 지운다. 기본이던 연결이면 같은 채널의 가장 오래된 다른 연결을 기본으로.
create or replace function public.member_channel_account_delete(p_actor_id uuid, p_account_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.member_channel_accounts%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  delete from public.member_channel_accounts a where a.id = p_account_id and a.owner_id = p_actor_id returning * into v_row;
  if not found then
    return false;
  end if;
  if v_row.is_default then
    update public.member_channel_accounts a set is_default = true, updated_at = now()
     where a.id = (select b.id from public.member_channel_accounts b
                   where b.owner_id = p_actor_id and b.channel = v_row.channel order by b.created_at limit 1);
  end if;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'member_channel_account.delete', 'member_channel_account', p_account_id::text, jsonb_build_object('channel', v_row.channel));
  return true;
end;
$$;

-- ---------------------------------------------------------------------
-- 권한: 보조 함수는 아무도, 공개 함수는 service_role만
-- ---------------------------------------------------------------------
revoke all on function private.member_api_key_provider_known(text) from public, anon, authenticated, service_role;
revoke all on function private.member_channel_known(text) from public, anon, authenticated, service_role;
revoke all on function private.member_channel_settings_valid(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.member_channel_account_json(public.member_channel_accounts) from public, anon, authenticated, service_role;
revoke all on function public.member_api_key_save(uuid, text, integer, integer, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.member_api_key_delete(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.member_api_key_list(uuid) from public, anon, authenticated, service_role;
revoke all on function public.member_api_key_read(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.member_channel_account_save(uuid, text, text, text, jsonb, text[], timestamptz, text, text, integer, integer, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.member_channel_account_list(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.member_channel_account_read_secret(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.member_channel_account_update(uuid, uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;
revoke all on function public.member_channel_account_mark_reconnect(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.member_channel_account_delete(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.member_api_key_save(uuid, text, integer, integer, text, text, text) to service_role;
grant execute on function public.member_api_key_delete(uuid, text) to service_role;
grant execute on function public.member_api_key_list(uuid) to service_role;
grant execute on function public.member_api_key_read(uuid, text) to service_role;
grant execute on function public.member_channel_account_save(uuid, text, text, text, jsonb, text[], timestamptz, text, text, integer, integer, text, text, text) to service_role;
grant execute on function public.member_channel_account_list(uuid, text) to service_role;
grant execute on function public.member_channel_account_read_secret(uuid, uuid) to service_role;
grant execute on function public.member_channel_account_update(uuid, uuid, text, jsonb, boolean) to service_role;
grant execute on function public.member_channel_account_mark_reconnect(uuid, uuid, text) to service_role;
grant execute on function public.member_channel_account_delete(uuid, uuid) to service_role;
