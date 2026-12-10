-- 발행 허브 H1 APPLY: migration 20261209220000_publish_hub.sql 바이트 그대로를 한 트랜잭션으로. 자체 멈춤 조건은 migration 머리.
begin;
-- =====================================================================
-- BE-PUBLISH-HUB H1: 한 번 쓰고 여러 곳에 발행(허브 DB) (Claude-backend, 2026-12-09)
-- 지시: Claude-master msg_3635b4d67285. 설계: .ai/results/BE-PUBLISH-HUB-DESIGN-20261209-CC-BACKEND-01.md
-- 결정: DEC-DOMAIN-PUBLISH-HUB 5~8항(1차 워드프레스+쓰레드·인스타·네이버, 티스토리 2차 / 네이버·티스토리 마지막 발행은 사람 /
--       허브는 위쪽 메뉴 새 칸 / 워드프레스는 처음엔 임시 글).
-- 앞 조건: 회원 R2·R3와 무관(그것들 없이도, 있어도 적용된다).
--
-- 1. 표: publish_hub_items(기본 콘텐츠), publish_hub_targets(플랫폼마다 한 줄), publish_hub_settings(워드프레스 주소·사용자 이름 등, 한 행).
--    RLS 켜고 모든 역할에서 회수. 서버(service_role) 함수로만.
-- 2. 함수: 원문 저장·보관, 발행 줄 저장, 발행 누름(queued), 취소, 발행기 임대·마지막 요청 표시·결과 기록, unknown 처리, 목록·한 건, 설정, 스위치 판정.
-- 3. 마지막 게시 재시도 0: final_attempts <= resend_approvals + 1(제약). 마지막 요청 전에 publish_hub_mark_final로 올려 커밋.
--    보호 트리거: 두 수는 줄지 않고 한 번에 1까지만 오름, 승인 수는 publish_hub_resolve(승인·사유·감사)로만, 보낸 기록이 있는 줄은 지우기·비우기 불가.
--    임대가 끊겼을 때 마지막 요청을 보낸 뒤면 unknown(사람 확인), 보내기 전이면 다시 queued. 자동으로 다시 보내는 길은 없다.
-- 4. 게시 스위치 scope에 wordpress·tistory를 더함(새 행 둘은 꺼짐). 변경·읽기 함수의 scope 목록도 같이.
-- 5. 운영자 API 키 저장소 provider에 wordpress_app_password를 더함(제약만. 저장·암호화 방식은 그대로).
-- 비밀값(응용 프로그램 비밀번호)은 이 표들에 두지 않는다. 오류 문장·감사에도 넣지 않는다.
-- =====================================================================

do $guard$
declare
  v_scopes text[];
  v_events text[];
  v_providers text[];
begin
  if to_regclass('public.publish_hub_items') is not null
     or to_regclass('public.publish_hub_targets') is not null
     or to_regclass('public.publish_hub_settings') is not null
     or to_regprocedure('public.publish_hub_live_gate(text)') is not null
     or to_regprocedure('public.publish_hub_note_kit_ref(uuid, text, text)') is not null
     or to_regprocedure('public.distribution_get_hub_live_controls(uuid)') is not null
     or to_regprocedure('public.publish_hub_targets_guard()') is not null then
    raise exception '허브 멈춤: 새 객체가 이미 있습니다.' using errcode = 'check_violation';
  end if;
  if to_regprocedure('public.distribution_assert_admin_actor(uuid)') is null
     or to_regclass('public.distribution_operator_api_keys') is null then
    raise exception '허브 멈춤: 관리자 확인 함수 또는 API 키 저장소가 없습니다.' using errcode = 'check_violation';
  end if;
  -- 바꿀 함수가 예상한 판인지(운영은 CRLF일 수 있어 줄끝을 맞춘 뒤 비교)
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.distribution_set_live_control(uuid, text, boolean, integer, text)')) is distinct from '5669e05c99236f2329670f07161e4e60'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.distribution_get_live_controls(uuid)')) is distinct from '82b892c35881966d24dc59c1be81e3cf' then
    raise exception '허브 멈춤: 게시 스위치 함수가 예상한 판이 아닙니다.' using errcode = 'check_violation';
  end if;
  select array_agg(m[1] order by m[1] collate "C") into v_scopes
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_runtime_controls'::regclass and c.conname = 'distribution_runtime_controls_scope_check';
  select array_agg(m[1] order by m[1] collate "C") into v_events
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_runtime_control_events'::regclass and c.conname = 'distribution_runtime_control_events_scope_check';
  if v_scopes is distinct from array['blog', 'global', 'instagram', 'threads']::text[]
     or v_events is distinct from array['blog', 'global', 'instagram', 'threads']::text[]
     or (select array_agg(c.scope order by c.scope collate "C") from public.distribution_runtime_controls c) is distinct from array['blog', 'global', 'instagram', 'threads']::text[] then
    raise exception '허브 멈춤: 게시 스위치 scope 목록이 예상(global·blog·threads·instagram)과 다릅니다.' using errcode = 'check_violation';
  end if;
  select array_agg(m[1] order by m[1] collate "C") into v_providers
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_operator_api_keys'::regclass and c.conname = 'distribution_operator_api_keys_provider_check';
  if v_providers is distinct from array['anthropic_api_key', 'apify_api_key', 'cronjob_org_api_key', 'facebook_app_id', 'facebook_app_secret', 'gemini_api_key', 'instagram_app_id', 'instagram_app_secret', 'instagram_unified_config_id', 'openai_api_key', 'perplexity_api_key', 'pexels_api_key', 'pixabay_api_key', 'threads_app_id', 'threads_app_secret', 'youtube_api_key']::text[] then
    raise exception '허브 멈춤: API 키 provider 목록이 예상(16개)과 다릅니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 0. 게시 스위치 scope 넓히기(+ wordpress, tistory 꺼짐)
-- ---------------------------------------------------------------------
alter table public.distribution_runtime_controls drop constraint distribution_runtime_controls_scope_check;
alter table public.distribution_runtime_controls add constraint distribution_runtime_controls_scope_check
  check (scope in ('global', 'blog', 'threads', 'instagram', 'wordpress', 'tistory'));
alter table public.distribution_runtime_control_events drop constraint distribution_runtime_control_events_scope_check;
alter table public.distribution_runtime_control_events add constraint distribution_runtime_control_events_scope_check
  check (scope in ('global', 'blog', 'threads', 'instagram', 'wordpress', 'tistory'));

-- 행 고정 트리거가 insert를 막으므로 이 두 행을 넣는 동안만 끈다(같은 거래 안).
alter table public.distribution_runtime_controls disable trigger distribution_runtime_controls_guard_row;
insert into public.distribution_runtime_controls (scope, reason) values
  ('wordpress', 'initial: closed'),
  ('tistory', 'initial: closed');
alter table public.distribution_runtime_controls enable trigger distribution_runtime_controls_guard_row;

create or replace function public.distribution_set_live_control(
  p_actor_id uuid,
  p_scope text,
  p_enabled boolean,
  p_expected_version integer,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.distribution_runtime_controls;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_scope is null or p_scope not in ('global', 'blog', 'threads', 'instagram', 'wordpress', 'tistory') then
    raise exception 'unknown runtime control scope' using errcode = 'invalid_parameter_value';
  end if;
  if p_enabled is null or v_reason is null then
    raise exception 'enabled and reason are required' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'reason too long' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_row from public.distribution_runtime_controls c where c.scope = p_scope for update;
  if not found then
    raise exception 'runtime control row missing' using errcode = 'no_data_found';
  end if;

  if v_row.live_enabled = p_enabled then
    return jsonb_build_object('scope', v_row.scope, 'live_enabled', v_row.live_enabled, 'version', v_row.version, 'changed', false);
  end if;
  if p_expected_version is null or p_expected_version <> v_row.version then
    raise exception 'VERSION_CONFLICT: runtime control version changed' using errcode = 'serialization_failure';
  end if;

  perform pg_catalog.set_config('distribution.runtime_control_write', '1', true);
  update public.distribution_runtime_controls
     set live_enabled = p_enabled,
         reason = v_reason,
         version = v_row.version + 1,
         updated_by = p_actor_id,
         updated_at = now()
   where scope = p_scope;
  insert into public.distribution_runtime_control_events (scope, from_enabled, to_enabled, from_version, to_version, reason, actor_id)
  values (p_scope, v_row.live_enabled, p_enabled, v_row.version, v_row.version + 1, v_reason, p_actor_id);
  perform pg_catalog.set_config('distribution.runtime_control_write', '', true);

  return jsonb_build_object('scope', p_scope, 'live_enabled', p_enabled, 'version', v_row.version + 1, 'changed', true);
end;
$$;

-- 기존 읽기 함수는 원래 네 행만 돌려준다. 지금 서버 코드(parseLiveControls)는 모르는 scope가 한 줄이라도 있으면
-- 전체를 버리고 닫힘으로 보므로, DB를 먼저 적용해도 쓰레드·인스타·블로그 판정과 스위치 화면이 그대로이게 한다.
create or replace function public.distribution_get_live_controls(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'scope', c.scope, 'live_enabled', c.live_enabled, 'version', c.version,
             'reason', c.reason, 'updated_by', c.updated_by, 'updated_at', c.updated_at)
           order by array_position(array['global', 'blog', 'threads', 'instagram'], c.scope))
    from public.distribution_runtime_controls c
    where c.scope in ('global', 'blog', 'threads', 'instagram')
  ), '[]'::jsonb);
end;
$$;

-- 허브 화면용 읽기: global + wordpress + tistory(같은 모양). 바꾸기는 기존 distribution_set_live_control.
create or replace function public.distribution_get_hub_live_controls(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'scope', c.scope, 'live_enabled', c.live_enabled, 'version', c.version,
             'reason', c.reason, 'updated_by', c.updated_by, 'updated_at', c.updated_at)
           order by array_position(array['global', 'wordpress', 'tistory'], c.scope))
    from public.distribution_runtime_controls c
    where c.scope in ('global', 'wordpress', 'tistory')
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 1. API 키 provider 하나 추가(워드프레스 응용 프로그램 비밀번호, 공백 뺀 24자를 서버가 암호화한 봉투만)
-- ---------------------------------------------------------------------
alter table public.distribution_operator_api_keys drop constraint distribution_operator_api_keys_provider_check;
alter table public.distribution_operator_api_keys add constraint distribution_operator_api_keys_provider_check
  check (provider in (
    'openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret',
    'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key',
    'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key',
    'facebook_app_id', 'facebook_app_secret',
    'instagram_unified_config_id',
    'wordpress_app_password'
  ));

-- ---------------------------------------------------------------------
-- 2. 표
-- ---------------------------------------------------------------------
create table public.publish_hub_items (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200 and title = btrim(title)),
  body_html text not null default '' check (char_length(body_html) <= 200000),
  summary text not null default '' check (char_length(summary) <= 300),
  tags text[] not null default '{}' check (cardinality(tags) <= 30),
  images jsonb not null default '[]'::jsonb check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 10),
  cover_index integer check (cover_index is null or cover_index between 0 and 9),
  link_url text check (link_url is null or (link_url ~ '^https://[^[:space:]]+$' and char_length(link_url) <= 2000)),
  version integer not null default 1 check (version >= 1),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index publish_hub_items_recent_idx on public.publish_hub_items (created_at desc, id desc);

create table public.publish_hub_targets (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.publish_hub_items (id) on delete restrict,
  platform text not null check (platform in ('wordpress', 'tistory', 'naver_blog', 'instagram', 'threads')),
  preview jsonb not null default '{}'::jsonb check (jsonb_typeof(preview) = 'object' and pg_column_size(preview) <= 131072),
  status text not null default 'draft'
    check (status in ('draft', 'queued', 'publishing', 'published', 'needs_human', 'failed', 'unknown', 'cancelled')),
  scheduled_at timestamptz,
  queued_at timestamptz,
  kit_ref text check (kit_ref is null or kit_ref ~ '^[A-Za-z0-9_-]{1,64}$'),
  external_id text check (external_id is null or char_length(external_id) between 1 and 200),
  external_url text check (external_url is null or (external_url ~ '^https://[^[:space:]]+$' and char_length(external_url) <= 2000)),
  error_code text check (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  error_message text check (error_message is null or char_length(error_message) <= 500),
  final_attempts integer not null default 0 check (final_attempts >= 0),
  resend_approvals integer not null default 0 check (resend_approvals >= 0),
  lease_owner text check (lease_owner is null or lease_owner ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  lease_until timestamptz,
  published_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (item_id, platform),
  -- 마지막 게시 요청은 승인 한 번마다 한 번만
  constraint publish_hub_targets_final_limit check (final_attempts <= resend_approvals + 1),
  -- 임대는 발행 중일 때만, 발행 중이면 반드시
  constraint publish_hub_targets_lease check ((status = 'publishing') = (lease_owner is not null and lease_until is not null)),
  -- 올라감은 글 번호나 주소가 있어야
  constraint publish_hub_targets_published_ref check (status <> 'published' or external_id is not null or external_url is not null),
  -- 사람이 발행 단추를 누르는 곳만 needs_human
  constraint publish_hub_targets_needs_human check (status <> 'needs_human' or platform in ('naver_blog', 'tistory'))
);
create index publish_hub_targets_queue_idx on public.publish_hub_targets (status, scheduled_at) where status in ('queued', 'publishing');

create table public.publish_hub_settings (
  id boolean primary key default true check (id),
  wp_site_url text check (wp_site_url is null or wp_site_url ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(/[A-Za-z0-9._~/-]{0,200})?$'),
  wp_username text check (wp_username is null or wp_username ~ '^[^[:space:]:]{1,60}$'),
  wp_default_category_id integer check (wp_default_category_id is null or wp_default_category_id between 1 and 2147483647),
  wp_post_status text not null default 'draft' check (wp_post_status in ('draft', 'publish')),
  tistory_blog_url text check (tistory_blog_url is null or tistory_blog_url ~ '^https://[a-z0-9-]{1,63}\.tistory\.com/?$'),
  version integer not null default 1 check (version >= 1),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);
insert into public.publish_hub_settings (id) values (true);

-- 발행 줄 보호(표 주인 권한의 직접 SQL도). 재시도 0을 지키는 두 수를 되돌리거나, 승인 기록 없이 승인 수를 올리거나,
-- 보낸 줄을 지우고 다시 만드는 길을 막는다. 승인 수는 publish_hub_resolve가 거래 안에서 남기는 표시가 있을 때만 오른다.
create or replace function public.publish_hub_targets_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'publish_hub_targets cannot be truncated' using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then
    if old.final_attempts > 0 or old.resend_approvals > 0 then
      raise exception 'publish_hub_targets row with a sent final request cannot be deleted' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.final_attempts <> 0 or new.resend_approvals <> 0 then
      raise exception 'publish_hub_targets new row must start with final_attempts 0 and resend_approvals 0' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.item_id <> old.item_id or new.platform <> old.platform or new.created_by <> old.created_by then
    raise exception 'publish_hub_targets id·item·platform·creator are immutable' using errcode = 'check_violation';
  end if;
  if new.final_attempts < old.final_attempts or new.final_attempts > old.final_attempts + 1 then
    raise exception 'publish_hub_targets final_attempts may only grow by one' using errcode = 'check_violation';
  end if;
  if new.resend_approvals < old.resend_approvals or new.resend_approvals > old.resend_approvals + 1 then
    raise exception 'publish_hub_targets resend_approvals may only grow by one' using errcode = 'check_violation';
  end if;
  if new.resend_approvals > old.resend_approvals
     and coalesce(pg_catalog.current_setting('publish_hub.resend_target', true), '') <> new.id::text then
    raise exception 'publish_hub_targets resend_approvals only via publish_hub_resolve' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger publish_hub_targets_guard before insert or update or delete on public.publish_hub_targets
  for each row execute function public.publish_hub_targets_guard();
create trigger publish_hub_targets_no_truncate before truncate on public.publish_hub_targets
  for each statement execute function public.publish_hub_targets_guard();

alter table public.publish_hub_items enable row level security;
alter table public.publish_hub_targets enable row level security;
alter table public.publish_hub_settings enable row level security;
revoke all on table public.publish_hub_items from public, anon, authenticated, service_role;
revoke all on table public.publish_hub_targets from public, anon, authenticated, service_role;
revoke all on table public.publish_hub_settings from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. 공용 도우미(내부, 실행 권한 없음)
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_fail(p_code text, p_message text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('ok', false, 'code', p_code, 'message', p_message);
$$;

create or replace function public.publish_hub_target_json(t public.publish_hub_targets)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'item_id', t.item_id, 'platform', t.platform, 'preview', t.preview, 'status', t.status,
    'scheduled_at', t.scheduled_at, 'queued_at', t.queued_at, 'kit_ref', t.kit_ref,
    'external_id', t.external_id, 'external_url', t.external_url,
    'error_code', t.error_code, 'error_message', t.error_message,
    'final_attempts', t.final_attempts, 'resend_approvals', t.resend_approvals,
    'final_sent', t.final_attempts > t.resend_approvals,
    'published_at', t.published_at, 'version', t.version, 'updated_at', t.updated_at);
$$;

create or replace function public.publish_hub_item_json(i public.publish_hub_items)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id, 'title', i.title, 'body_html', i.body_html, 'summary', i.summary, 'tags', to_jsonb(i.tags),
    'images', i.images, 'cover_index', i.cover_index, 'link_url', i.link_url, 'version', i.version,
    'created_by', i.created_by, 'created_at', i.created_at, 'updated_at', i.updated_at, 'archived_at', i.archived_at);
$$;

-- ---------------------------------------------------------------------
-- 4. 원문 저장(새로 만들기 / 고치기)
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_save_item(
  p_actor_id uuid,
  p_item_id uuid,
  p_expected_version integer,
  p_title text,
  p_body_html text,
  p_summary text,
  p_tags text[],
  p_images jsonb,
  p_cover_index integer,
  p_link_url text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_summary text := btrim(coalesce(p_summary, ''));
  v_body text := coalesce(p_body_html, '');
  v_tags text[];
  v_images jsonb := coalesce(p_images, '[]'::jsonb);
  v_link text := nullif(btrim(coalesce(p_link_url, '')), '');
  v_img jsonb;
  v_item public.publish_hub_items%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if char_length(v_title) not between 1 and 200 then
    return public.publish_hub_fail('INVALID_INPUT', '제목은 1~200자로 적어 주세요.');
  end if;
  if char_length(v_body) > 200000 then
    return public.publish_hub_fail('INVALID_INPUT', '본문이 너무 깁니다.');
  end if;
  if char_length(v_summary) > 300 then
    return public.publish_hub_fail('INVALID_INPUT', '짧은 소개는 300자까지입니다.');
  end if;
  -- 태그: 앞뒤 공백·빈 값·# 앞머리 정리, 겹침 제거(처음 순서 유지)
  select coalesce(array_agg(t order by first_pos), '{}') into v_tags
  from (
    select t, min(pos) first_pos
    from (select btrim(regexp_replace(x, '^#+', '')) t, pos from unnest(coalesce(p_tags, '{}'::text[])) with ordinality u(x, pos)) s
    where t <> ''
    group by t
  ) d;
  if cardinality(v_tags) > 30 or exists (select 1 from unnest(v_tags) t where char_length(t) > 30 or t ~ '[[:space:],#]') then
    return public.publish_hub_fail('INVALID_INPUT', '태그는 30개까지, 하나에 30자까지이고 띄어쓰기·쉼표·#은 넣을 수 없습니다.');
  end if;
  if jsonb_typeof(v_images) <> 'array' or jsonb_array_length(v_images) > 10 then
    return public.publish_hub_fail('INVALID_INPUT', '사진은 10장까지입니다.');
  end if;
  for v_img in select e from jsonb_array_elements(v_images) e loop
    if jsonb_typeof(v_img) <> 'object'
       or jsonb_typeof(v_img -> 'path') <> 'string'
       or (v_img ->> 'path') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]*$' or char_length(v_img ->> 'path') > 500
       or (v_img ->> 'path') ~ '(^|/)\.\.?(/|$)'
       or (v_img ? 'alt' and (jsonb_typeof(v_img -> 'alt') <> 'string' or char_length(v_img ->> 'alt') > 200))
       or exists (select 1 from jsonb_object_keys(v_img) k where k not in ('path', 'alt')) then
      return public.publish_hub_fail('INVALID_INPUT', '사진 정보가 올바르지 않습니다.');
    end if;
  end loop;
  if p_cover_index is not null and (p_cover_index < 0 or p_cover_index >= jsonb_array_length(v_images)) then
    return public.publish_hub_fail('INVALID_INPUT', '대표 사진 번호가 사진 목록 밖입니다.');
  end if;
  if v_link is not null and (v_link !~ '^https://[^[:space:]]+$' or char_length(v_link) > 2000) then
    return public.publish_hub_fail('INVALID_INPUT', '원문 링크는 https 주소만 됩니다.');
  end if;

  if p_item_id is null then
    insert into public.publish_hub_items (title, body_html, summary, tags, images, cover_index, link_url, created_by, updated_by)
    values (v_title, v_body, v_summary, v_tags, v_images, p_cover_index, v_link, p_actor_id, p_actor_id)
    returning * into v_item;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'publish_hub.item_create', 'publish_hub_item', v_item.id::text, null);
  else
    select * into v_item from public.publish_hub_items i where i.id = p_item_id for update;
    if not found then
      return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
    end if;
    if v_item.archived_at is not null then
      return public.publish_hub_fail('INVALID_TRANSITION', '보관한 원문은 고칠 수 없습니다.');
    end if;
    if p_expected_version is null or p_expected_version <> v_item.version then
      return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
    end if;
    update public.publish_hub_items
       set title = v_title, body_html = v_body, summary = v_summary, tags = v_tags, images = v_images,
           cover_index = p_cover_index, link_url = v_link, version = version + 1, updated_by = p_actor_id, updated_at = now()
     where id = p_item_id
    returning * into v_item;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'publish_hub.item_update', 'publish_hub_item', v_item.id::text, jsonb_build_object('version', v_item.version));
  end if;
  return jsonb_build_object('ok', true, 'item', public.publish_hub_item_json(v_item));
end;
$$;

-- 보관(목록에서 숨김). 보내는 중인 줄이 있으면 거절.
create or replace function public.publish_hub_archive_item(p_actor_id uuid, p_item_id uuid, p_expected_version integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_item from public.publish_hub_items i where i.id = p_item_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
  end if;
  if v_item.archived_at is not null then
    return jsonb_build_object('ok', true, 'item', public.publish_hub_item_json(v_item));
  end if;
  if p_expected_version is null or p_expected_version <> v_item.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  if exists (select 1 from public.publish_hub_targets t where t.item_id = p_item_id and t.status in ('queued', 'publishing')) then
    return public.publish_hub_fail('INVALID_TRANSITION', '보내는 중인 플랫폼이 있어 보관할 수 없습니다.');
  end if;
  update public.publish_hub_items set archived_at = now(), version = version + 1, updated_by = p_actor_id, updated_at = now()
   where id = p_item_id returning * into v_item;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.item_archive', 'publish_hub_item', v_item.id::text, null);
  return jsonb_build_object('ok', true, 'item', public.publish_hub_item_json(v_item));
end;
$$;

-- ---------------------------------------------------------------------
-- 5. 발행 줄 저장(플랫폼별 미리보기). 보내기 전 상태(draft·failed·cancelled)에서만.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_save_target(
  p_actor_id uuid,
  p_item_id uuid,
  p_platform text,
  p_preview jsonb,
  p_expected_version integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
  v_t public.publish_hub_targets%rowtype;
  v_preview jsonb := coalesce(p_preview, '{}'::jsonb);
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_platform is null or p_platform not in ('wordpress', 'tistory', 'naver_blog', 'instagram', 'threads') then
    return public.publish_hub_fail('INVALID_INPUT', '모르는 플랫폼입니다.');
  end if;
  if jsonb_typeof(v_preview) <> 'object' or pg_column_size(v_preview) > 131072 then
    return public.publish_hub_fail('INVALID_INPUT', '미리보기 내용이 올바르지 않거나 너무 깁니다.');
  end if;
  select * into v_item from public.publish_hub_items i where i.id = p_item_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
  end if;
  if v_item.archived_at is not null then
    return public.publish_hub_fail('INVALID_TRANSITION', '보관한 원문입니다.');
  end if;
  select * into v_t from public.publish_hub_targets t where t.item_id = p_item_id and t.platform = p_platform for update;
  if not found then
    insert into public.publish_hub_targets (item_id, platform, preview, created_by)
    values (p_item_id, p_platform, v_preview, p_actor_id)
    returning * into v_t;
  else
    if v_t.status not in ('draft', 'failed', 'cancelled') then
      return public.publish_hub_fail('INVALID_TRANSITION', '보내는 중이거나 이미 처리된 플랫폼은 미리보기를 고칠 수 없습니다.');
    end if;
    if p_expected_version is null or p_expected_version <> v_t.version then
      return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
    end if;
    -- 한 번 보낸 줄(final_attempts > resend_approvals)은 상태와 이유를 그대로 둔다(failed·cancelled 유지).
    -- draft로 바꾸면 발행 누름·다시 보내기 승인·닫기가 모두 막혀 갇히기 때문. 고친 뒤에는 "다시 보내기 승인"으로 보낸다.
    update public.publish_hub_targets
       set preview = v_preview,
           status = case when v_t.final_attempts > v_t.resend_approvals then v_t.status else 'draft' end,
           error_code = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_code else null end,
           error_message = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_message else null end,
           version = version + 1, updated_at = now()
     where id = v_t.id
    returning * into v_t;
  end if;
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- ---------------------------------------------------------------------
-- 6. 발행 누름: 고른 플랫폼 줄을 한 번에 queued로(게시는 하지 않음). 하나라도 안 되면 아무것도 바꾸지 않음.
--    마지막 요청을 이미 보낸 줄(final_sent)은 unknown 처리의 "다시 보내기 승인"으로만 다시 보낸다.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_queue(
  p_actor_id uuid,
  p_item_id uuid,
  p_platforms text[],
  p_scheduled_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
  v_platforms text[];
  v_count integer;
  v_bad text;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select coalesce(array_agg(distinct x order by x), '{}') into v_platforms from unnest(coalesce(p_platforms, '{}'::text[])) x;
  if cardinality(v_platforms) = 0 then
    return public.publish_hub_fail('INVALID_INPUT', '발행할 플랫폼을 하나 이상 골라 주세요.');
  end if;
  if exists (select 1 from unnest(v_platforms) x where x not in ('wordpress', 'tistory', 'naver_blog', 'instagram', 'threads')) then
    return public.publish_hub_fail('INVALID_INPUT', '모르는 플랫폼입니다.');
  end if;
  if p_scheduled_at is not null and (p_scheduled_at < now() - interval '1 minute' or p_scheduled_at > now() + interval '90 days') then
    return public.publish_hub_fail('INVALID_INPUT', '예약 시각은 지금부터 90일 안으로 골라 주세요.');
  end if;
  select * into v_item from public.publish_hub_items i where i.id = p_item_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
  end if;
  if v_item.archived_at is not null then
    return public.publish_hub_fail('INVALID_TRANSITION', '보관한 원문입니다.');
  end if;
  perform 1 from public.publish_hub_targets t where t.item_id = p_item_id and t.platform = any (v_platforms) order by t.platform for update;
  select count(*) into v_count from public.publish_hub_targets t where t.item_id = p_item_id and t.platform = any (v_platforms);
  if v_count <> cardinality(v_platforms) then
    return public.publish_hub_fail('INVALID_INPUT', '미리보기를 먼저 만든 플랫폼만 발행할 수 있습니다.');
  end if;
  select t.platform into v_bad from public.publish_hub_targets t
   where t.item_id = p_item_id and t.platform = any (v_platforms)
     and (t.status not in ('draft', 'failed', 'cancelled') or t.final_attempts > t.resend_approvals)
   order by t.platform limit 1;
  if v_bad is not null then
    return public.publish_hub_fail('INVALID_TRANSITION', '이미 보냈거나 보내는 중인 플랫폼이 있습니다: ' || v_bad);
  end if;
  update public.publish_hub_targets
     set status = 'queued', scheduled_at = p_scheduled_at, queued_at = now(), error_code = null, error_message = null,
         version = version + 1, updated_at = now()
   where item_id = p_item_id and platform = any (v_platforms);
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.queue', 'publish_hub_item', p_item_id::text,
          jsonb_build_object('platforms', to_jsonb(v_platforms), 'scheduled', p_scheduled_at is not null));
  return jsonb_build_object('ok', true, 'targets', (
    select jsonb_agg(public.publish_hub_target_json(t) order by t.platform)
    from public.publish_hub_targets t where t.item_id = p_item_id and t.platform = any (v_platforms)));
end;
$$;

-- 대기 중인 줄 취소(아직 임대 전만).
create or replace function public.publish_hub_cancel_target(p_actor_id uuid, p_target_id uuid, p_expected_version integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '발행 줄을 찾을 수 없습니다.');
  end if;
  if v_t.status <> 'queued' then
    return public.publish_hub_fail('INVALID_TRANSITION', '대기 중인 플랫폼만 취소할 수 있습니다.');
  end if;
  if p_expected_version is null or p_expected_version <> v_t.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 바뀌었습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  update public.publish_hub_targets set status = 'cancelled', version = version + 1, updated_at = now()
   where id = p_target_id returning * into v_t;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.cancel', 'publish_hub_target', v_t.id::text, jsonb_build_object('platform', v_t.platform));
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. 발행기(서버 내부, 관리자 없음: cron 비밀 확인 또는 관리자 확인을 마친 서버 경로만 부름)
-- ---------------------------------------------------------------------
-- 끊긴 임대 정리: 마지막 요청을 보낸 뒤면 unknown(사람 확인), 보내기 전이면 queued로 되돌림.
create or replace function public.publish_hub_sweep_leases()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  with x as (
    update public.publish_hub_targets t
       set status = case when t.final_attempts > t.resend_approvals then 'unknown' else 'queued' end,
           error_code = case when t.final_attempts > t.resend_approvals then 'LEASE_EXPIRED_AFTER_SEND' else t.error_code end,
           error_message = case when t.final_attempts > t.resend_approvals
                                then '마지막 게시 요청을 보낸 뒤 결과를 받지 못했습니다. 플랫폼에서 올라갔는지 확인해 주세요.'
                                else t.error_message end,
           lease_owner = null, lease_until = null, version = t.version + 1, updated_at = now()
     where t.status = 'publishing' and t.lease_until < now()
    returning t.id, t.status
  )
  select count(*) into v_n from x;
  return v_n;
end;
$$;

-- 줄 하나 임대. p_target_id를 주면 그 줄만(바로 발행), 없으면 때가 된 가장 오래된 줄.
create or replace function public.publish_hub_claim(p_worker text, p_lease_seconds integer, p_target_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_item public.publish_hub_items%rowtype;
begin
  perform public.distribution_assert_worker_ref(p_worker);
  if p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'lease seconds must be 30..600' using errcode = 'invalid_parameter_value';
  end if;
  perform public.publish_hub_sweep_leases();
  select * into v_t from public.publish_hub_targets t
   where t.status = 'queued'
     and (t.scheduled_at is null or t.scheduled_at <= now())
     and (p_target_id is null or t.id = p_target_id)
   order by coalesce(t.scheduled_at, t.queued_at), t.id
   for update skip locked
   limit 1;
  if not found then
    return jsonb_build_object('ok', true, 'target', null);
  end if;
  update public.publish_hub_targets
     set status = 'publishing', lease_owner = p_worker, lease_until = now() + make_interval(secs => p_lease_seconds),
         version = version + 1, updated_at = now()
   where id = v_t.id
  returning * into v_t;
  select * into v_item from public.publish_hub_items i where i.id = v_t.item_id;
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t), 'item', public.publish_hub_item_json(v_item));
end;
$$;

-- 마지막 게시 요청 직전에 부르고 커밋한다. 이 승인 회차에 이미 보냈으면 거절(재시도 0).
create or replace function public.publish_hub_mark_final(p_target_id uuid, p_worker text, p_kit_ref text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
begin
  perform public.distribution_assert_worker_ref(p_worker);
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found or v_t.status <> 'publishing' or v_t.lease_owner is distinct from p_worker or v_t.lease_until <= now() then
    return public.publish_hub_fail('LEASE_LOST', '임대가 없거나 끝났습니다. 게시 요청을 보내지 마세요.');
  end if;
  if v_t.final_attempts > v_t.resend_approvals then
    return public.publish_hub_fail('FINAL_ALREADY_SENT', '이미 마지막 게시 요청을 보냈습니다. 다시 보내려면 관리자 승인이 필요합니다.');
  end if;
  if p_kit_ref is not null and p_kit_ref !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'invalid kit ref' using errcode = 'invalid_parameter_value';
  end if;
  update public.publish_hub_targets
     set final_attempts = final_attempts + 1, kit_ref = coalesce(p_kit_ref, kit_ref), version = version + 1, updated_at = now()
   where id = p_target_id
  returning * into v_t;
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- 키트 글 번호 미리 적기(임대 주인만, 마지막 요청 표시 전). 표시가 거절되거나 끊겨 다시 실행할 때 키트 글을 또 만들지 않고 이 번호를 다시 쓴다.
create or replace function public.publish_hub_note_kit_ref(p_target_id uuid, p_worker text, p_kit_ref text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
begin
  perform public.distribution_assert_worker_ref(p_worker);
  if p_kit_ref is null or p_kit_ref !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'invalid kit ref' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found or v_t.status <> 'publishing' or v_t.lease_owner is distinct from p_worker or v_t.lease_until <= now() then
    return public.publish_hub_fail('LEASE_LOST', '임대가 없거나 끝났습니다.');
  end if;
  update public.publish_hub_targets set kit_ref = p_kit_ref, version = version + 1, updated_at = now()
   where id = p_target_id
  returning * into v_t;
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- 결과 기록. 임대 주인만. published·unknown은 마지막 요청을 보낸 뒤에만. needs_human은 네이버·티스토리만(제약).
-- needs_human도 안내(이유 코드·문구)를 함께 남길 수 있다(예: NAVER_OLD_CONTENT, 네이버 입력기의 글은 예전 내용).
create or replace function public.publish_hub_record_result(
  p_target_id uuid,
  p_worker text,
  p_status text,
  p_kit_ref text,
  p_external_id text,
  p_external_url text,
  p_error_code text,
  p_error_message text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_sent boolean;
begin
  perform public.distribution_assert_worker_ref(p_worker);
  if p_status is null or p_status not in ('published', 'needs_human', 'failed', 'unknown') then
    raise exception 'invalid result status' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found or v_t.status <> 'publishing' or v_t.lease_owner is distinct from p_worker then
    return public.publish_hub_fail('LEASE_LOST', '임대가 없거나 다른 곳으로 넘어갔습니다.');
  end if;
  v_sent := v_t.final_attempts > v_t.resend_approvals;
  if p_status in ('published', 'unknown') and not v_sent then
    return public.publish_hub_fail('FINAL_NOT_MARKED', '마지막 게시 요청 표시 없이 올라감·모름을 적을 수 없습니다.');
  end if;
  if p_status = 'needs_human' and v_t.platform not in ('naver_blog', 'tistory') then
    return public.publish_hub_fail('INVALID_INPUT', '사람 발행 대기는 네이버·티스토리만입니다.');
  end if;
  if p_status = 'published' and nullif(btrim(coalesce(p_external_id, '')), '') is null and nullif(btrim(coalesce(p_external_url, '')), '') is null then
    return public.publish_hub_fail('INVALID_INPUT', '올라감에는 글 번호나 주소가 필요합니다.');
  end if;
  if p_status in ('failed', 'unknown') and p_error_code is null then
    return public.publish_hub_fail('INVALID_INPUT', '실패·모름에는 이유 코드가 필요합니다.');
  end if;
  update public.publish_hub_targets
     set status = p_status,
         kit_ref = coalesce(p_kit_ref, kit_ref),
         external_id = coalesce(nullif(btrim(coalesce(p_external_id, '')), ''), external_id),
         external_url = coalesce(nullif(btrim(coalesce(p_external_url, '')), ''), external_url),
         error_code = case when p_status in ('failed', 'unknown', 'needs_human') then p_error_code else null end,
         error_message = case when p_status in ('failed', 'unknown', 'needs_human') and p_error_code is not null then left(p_error_message, 500) else null end,
         published_at = case when p_status = 'published' then now() else published_at end,
         lease_owner = null, lease_until = null, version = version + 1, updated_at = now()
   where id = p_target_id
  returning * into v_t;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (null, 'system', 'publish_hub.result', 'publish_hub_target', v_t.id::text,
          jsonb_build_object('platform', v_t.platform, 'status', v_t.status, 'error_code', v_t.error_code, 'final_attempts', v_t.final_attempts));
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- ---------------------------------------------------------------------
-- 8. 사람 확인(관리자, 감사): 주소 적기 / 다시 보내기 1회 승인 / 안 올림으로 닫기
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_resolve(
  p_actor_id uuid,
  p_target_id uuid,
  p_expected_version integer,
  p_action text,
  p_external_url text,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_url text := nullif(btrim(coalesce(p_external_url, '')), '');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_sent boolean;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_action is null or p_action not in ('mark_published', 'approve_resend', 'dismiss') then
    return public.publish_hub_fail('INVALID_INPUT', '모르는 처리입니다.');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    return public.publish_hub_fail('INVALID_INPUT', '사유는 500자까지입니다.');
  end if;
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '발행 줄을 찾을 수 없습니다.');
  end if;
  if p_expected_version is null or p_expected_version <> v_t.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 바뀌었습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  v_sent := v_t.final_attempts > v_t.resend_approvals;

  if p_action = 'mark_published' then
    if v_t.status not in ('unknown', 'needs_human', 'failed') then
      return public.publish_hub_fail('INVALID_TRANSITION', '확인이 필요한 줄만 주소를 적을 수 있습니다.');
    end if;
    if v_url is null or v_url !~ '^https://[^[:space:]]+$' or char_length(v_url) > 2000 then
      return public.publish_hub_fail('INVALID_INPUT', '올라간 글의 https 주소를 적어 주세요.');
    end if;
    update public.publish_hub_targets
       set status = 'published', external_url = v_url, published_at = now(), error_code = null, error_message = null,
           version = version + 1, updated_at = now()
     where id = p_target_id returning * into v_t;
  elsif p_action = 'approve_resend' then
    if v_t.status not in ('unknown', 'failed', 'cancelled') or not v_sent then
      return public.publish_hub_fail('INVALID_TRANSITION', '마지막 게시 요청을 이미 보낸 줄만 다시 보내기를 승인할 수 있습니다.');
    end if;
    if v_reason is null then
      return public.publish_hub_fail('INVALID_INPUT', '플랫폼에 글이 없음을 확인한 내용을 사유로 적어 주세요.');
    end if;
    -- 보호 트리거가 이 줄의 승인 수 올리기를 받도록 거래 안 표시(바로 지움)
    perform pg_catalog.set_config('publish_hub.resend_target', p_target_id::text, true);
    update public.publish_hub_targets
       set status = 'queued', resend_approvals = resend_approvals + 1, scheduled_at = null, queued_at = now(),
           error_code = null, error_message = null, version = version + 1, updated_at = now()
     where id = p_target_id returning * into v_t;
    perform pg_catalog.set_config('publish_hub.resend_target', '', true);
  else
    if v_t.status not in ('unknown', 'needs_human', 'failed') then
      return public.publish_hub_fail('INVALID_TRANSITION', '확인이 필요한 줄만 닫을 수 있습니다.');
    end if;
    update public.publish_hub_targets
       set status = 'cancelled', version = version + 1, updated_at = now()
     where id = p_target_id returning * into v_t;
  end if;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'publish_hub.resolve', 'publish_hub_target', v_t.id::text, v_reason,
          jsonb_build_object('platform', v_t.platform, 'action', p_action, 'status', v_t.status, 'resend_approvals', v_t.resend_approvals));
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- ---------------------------------------------------------------------
-- 9. 읽기(관리자)
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_list_items(p_actor_id uuid, p_limit integer, p_include_archived boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return jsonb_build_object('ok', true, 'items', coalesce((
    select jsonb_agg(x.j order by x.created_at desc, x.id desc)
    from (
      select i.id, i.created_at, jsonb_build_object(
               'id', i.id, 'title', i.title, 'created_at', i.created_at, 'updated_at', i.updated_at,
               'archived_at', i.archived_at, 'version', i.version,
               'targets', coalesce((
                 select jsonb_agg(jsonb_build_object('id', t.id, 'platform', t.platform, 'status', t.status,
                                                     'external_url', t.external_url, 'scheduled_at', t.scheduled_at,
                                                     'error_code', t.error_code)
                                  order by array_position(array['wordpress', 'tistory', 'naver_blog', 'instagram', 'threads'], t.platform))
                 from public.publish_hub_targets t where t.item_id = i.id), '[]'::jsonb)) j
      from public.publish_hub_items i
      where coalesce(p_include_archived, false) or i.archived_at is null
      order by i.created_at desc, i.id desc
      limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) x
  ), '[]'::jsonb));
end;
$$;

create or replace function public.publish_hub_get_item(p_actor_id uuid, p_item_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_item from public.publish_hub_items i where i.id = p_item_id;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
  end if;
  return jsonb_build_object('ok', true, 'item', public.publish_hub_item_json(v_item), 'targets', coalesce((
    select jsonb_agg(public.publish_hub_target_json(t)
                     order by array_position(array['wordpress', 'tistory', 'naver_blog', 'instagram', 'threads'], t.platform))
    from public.publish_hub_targets t where t.item_id = p_item_id), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- 10. 설정(워드프레스 주소·사용자 이름·기본 분류·글 상태, 티스토리 블로그 주소). 비밀번호는 API 키 저장소.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_settings_json(s public.publish_hub_settings)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'wp_site_url', s.wp_site_url, 'wp_username', s.wp_username, 'wp_default_category_id', s.wp_default_category_id,
    'wp_post_status', s.wp_post_status, 'tistory_blog_url', s.tistory_blog_url,
    'wp_password_saved', exists (select 1 from public.distribution_operator_api_keys k where k.provider = 'wordpress_app_password'),
    'version', s.version, 'updated_at', s.updated_at);
$$;

create or replace function public.publish_hub_get_settings(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.publish_hub_settings%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_s from public.publish_hub_settings s where s.id;
  return jsonb_build_object('ok', true, 'settings', public.publish_hub_settings_json(v_s));
end;
$$;

-- 발행기용(관리자 없음). 비밀번호 봉투는 여기서 주지 않는다(API 키 저장소 서버 읽기로 따로).
create or replace function public.publish_hub_read_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.publish_hub_settings%rowtype;
begin
  select * into v_s from public.publish_hub_settings s where s.id;
  return public.publish_hub_settings_json(v_s);
end;
$$;

create or replace function public.publish_hub_save_settings(
  p_actor_id uuid,
  p_expected_version integer,
  p_wp_site_url text,
  p_wp_username text,
  p_wp_default_category_id integer,
  p_wp_post_status text,
  p_tistory_blog_url text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_s public.publish_hub_settings%rowtype;
  v_site text := rtrim(nullif(btrim(coalesce(p_wp_site_url, '')), ''), '/');
  v_user text := nullif(btrim(coalesce(p_wp_username, '')), '');
  v_tistory text := nullif(btrim(coalesce(p_tistory_blog_url, '')), '');
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if v_site is not null and v_site !~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(/[A-Za-z0-9._~/-]{0,200})?$' then
    return public.publish_hub_fail('INVALID_INPUT', '워드프레스 주소는 https://로 시작하는 소문자 주소로 적어 주세요.');
  end if;
  if v_user is not null and v_user !~ '^[^[:space:]:]{1,60}$' then
    return public.publish_hub_fail('INVALID_INPUT', '워드프레스 사용자 이름에는 띄어쓰기와 쌍점(:)을 넣을 수 없습니다.');
  end if;
  if p_wp_default_category_id is not null and p_wp_default_category_id < 1 then
    return public.publish_hub_fail('INVALID_INPUT', '기본 분류 번호가 올바르지 않습니다.');
  end if;
  if coalesce(p_wp_post_status, '') not in ('draft', 'publish') then
    return public.publish_hub_fail('INVALID_INPUT', '글 상태는 임시 글(draft) 또는 공개(publish)입니다.');
  end if;
  if v_tistory is not null and v_tistory !~ '^https://[a-z0-9-]{1,63}\.tistory\.com/?$' then
    return public.publish_hub_fail('INVALID_INPUT', '티스토리 주소는 https://이름.tistory.com 모양으로 적어 주세요.');
  end if;
  select * into v_s from public.publish_hub_settings s where s.id for update;
  if p_expected_version is null or p_expected_version <> v_s.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  update public.publish_hub_settings
     set wp_site_url = v_site, wp_username = v_user, wp_default_category_id = p_wp_default_category_id,
         wp_post_status = p_wp_post_status, tistory_blog_url = v_tistory,
         version = version + 1, updated_by = p_actor_id, updated_at = now()
   where id
  returning * into v_s;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.settings_update', 'publish_hub_settings', 'singleton',
          jsonb_build_object('wp_post_status', v_s.wp_post_status, 'wp_site_set', v_s.wp_site_url is not null));
  return jsonb_build_object('ok', true, 'settings', public.publish_hub_settings_json(v_s));
end;
$$;

-- ---------------------------------------------------------------------
-- 11. 스위치 판정(발행기용): 전역 AND 그 플랫폼. 네이버는 키트가 보는 blog 스위치. 행이 없으면 닫힘.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_live_gate(p_platform text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select g.live_enabled and c.live_enabled
    from public.distribution_runtime_controls c
    join public.distribution_runtime_controls g on g.scope = 'global'
    where c.scope = case p_platform
                      when 'naver_blog' then 'blog'
                      when 'wordpress' then 'wordpress'
                      when 'tistory' then 'tistory'
                      when 'instagram' then 'instagram'
                      when 'threads' then 'threads'
                    end
  ), false);
$$;

-- ---------------------------------------------------------------------
-- 12. 권한: 서버(service_role)만. 내부 도우미는 아무도 실행 못 함.
-- ---------------------------------------------------------------------
revoke all on function public.publish_hub_fail(text, text) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_target_json(public.publish_hub_targets) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_item_json(public.publish_hub_items) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_settings_json(public.publish_hub_settings) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_sweep_leases() from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_targets_guard() from public, anon, authenticated, service_role;

revoke all on function public.publish_hub_save_item(uuid, uuid, integer, text, text, text, text[], jsonb, integer, text) from public, anon, authenticated;
revoke all on function public.publish_hub_archive_item(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.publish_hub_save_target(uuid, uuid, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.publish_hub_queue(uuid, uuid, text[], timestamptz) from public, anon, authenticated;
revoke all on function public.publish_hub_cancel_target(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.publish_hub_claim(text, integer, uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_mark_final(uuid, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_note_kit_ref(uuid, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_record_result(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_resolve(uuid, uuid, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_list_items(uuid, integer, boolean) from public, anon, authenticated;
revoke all on function public.publish_hub_get_item(uuid, uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_get_settings(uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_read_settings() from public, anon, authenticated;
revoke all on function public.publish_hub_save_settings(uuid, integer, text, text, integer, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_live_gate(text) from public, anon, authenticated;
revoke all on function public.distribution_get_hub_live_controls(uuid) from public, anon, authenticated;

grant execute on function public.publish_hub_save_item(uuid, uuid, integer, text, text, text, text[], jsonb, integer, text) to service_role;
grant execute on function public.publish_hub_archive_item(uuid, uuid, integer) to service_role;
grant execute on function public.publish_hub_save_target(uuid, uuid, text, jsonb, integer) to service_role;
grant execute on function public.publish_hub_queue(uuid, uuid, text[], timestamptz) to service_role;
grant execute on function public.publish_hub_cancel_target(uuid, uuid, integer) to service_role;
grant execute on function public.publish_hub_claim(text, integer, uuid) to service_role;
grant execute on function public.publish_hub_mark_final(uuid, text, text) to service_role;
grant execute on function public.publish_hub_note_kit_ref(uuid, text, text) to service_role;
grant execute on function public.publish_hub_record_result(uuid, text, text, text, text, text, text, text) to service_role;
grant execute on function public.publish_hub_resolve(uuid, uuid, integer, text, text, text) to service_role;
grant execute on function public.publish_hub_list_items(uuid, integer, boolean) to service_role;
grant execute on function public.publish_hub_get_item(uuid, uuid) to service_role;
grant execute on function public.publish_hub_get_settings(uuid) to service_role;
grant execute on function public.publish_hub_read_settings() to service_role;
grant execute on function public.publish_hub_save_settings(uuid, integer, text, text, integer, text, text) to service_role;
grant execute on function public.publish_hub_live_gate(text) to service_role;
grant execute on function public.distribution_get_hub_live_controls(uuid) to service_role;
commit;
