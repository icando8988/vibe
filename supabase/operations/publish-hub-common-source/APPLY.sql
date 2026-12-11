-- 공통 원문 APPLY: migration 20261210160000_publish_hub_common_source.sql 바이트 그대로를 한 트랜잭션으로. 앞 조건: 허브·사진 정리·사진 정리 안전장치(2번). 멈춤 검사는 migration 머리에 있음.
begin;
-- =====================================================================
-- 다섯 채널 공통 원문(Claude-backend, 2026-12-10)
-- 지시: Codex-master msg_7c7fa613346a·msg_1b955ef22570·msg_7742491b50cb. 계약: .ai/results/BE-COMMON-SOURCE-CONTRACT-215D697-CC-BACKEND-01.md(R2 보완 우선)
-- 근거: MASTER_DEVELOPMENT_PLAN §13.1(2026-12-10 주인님 지시) 1번 행.
-- 앞 조건: 허브(20261209220000)·사진 정리(20261210130000)·사진 정리 안전장치 R2(20261210150000).
--
-- 1. 새 원문 표 없음. publish_hub_items = 공통 원문, publish_hub_targets = 채널 초안.
--    items에 출처(origin_channel·origin_ref)와 만들기 요청 키(request_key, 멱등)를 더한다.
-- 2. 원문 버전: publish_hub_item_versions. items의 version이 오를 때마다(옛 publish_hub_save_item 경로 포함) 트리거가 한 행.
-- 3. 채널 초안: source_version(만들 때 쓴 원문 버전), preview_source_hash(원문에서 만든 순간의 미리보기 지문 = 손으로 고쳤는지 판정).
--    처음 넣을 때 트리거가 비어 있으면 채운다(옛 publish_hub_save_target 경로 포함).
-- 4. 갱신 전 미리보기 보관: publish_hub_target_revisions(초안마다 최근 10개).
-- 5. 키트 글 연결: publish_hub_kit_links(쓰레드·인스타·네이버블로그 글 ↔ 원문).
-- 6. 사진 사용 판정이 보관 미리보기 경로도 본다(옛 원문 버전은 보지 않음 = 보기 전용, 버전 지우기가 사진 보호를 바꾸지 않음).
--    보관 미리보기 지우기는 갱신·되돌리기 안에서만, R2 공유 잠금(4242,1)을 쥔 뒤. 정리의 다시 확인(배타 잠금)과 겹치지 않는다.
--    버전 정리는 매일 정리가 사진 후보를 고르기 전에 부르고, 같은 배타 잠금 안에서 돈다.
-- 7. 기존 publish_hub_save_item·save_target·queue·발행기·스위치·재시도 0은 바꾸지 않는다. 새 함수는 모두 새 이름, 새 인자는 기본값 없음.
-- =====================================================================

do $guard$
begin
  if to_regclass('public.publish_hub_item_versions') is not null
     or to_regclass('public.publish_hub_target_revisions') is not null
     or to_regclass('public.publish_hub_kit_links') is not null
     or to_regprocedure('public.publish_hub_save_source(uuid, uuid, integer, uuid, text, text, text, text, text, text[], jsonb, integer, text)') is not null
     or to_regprocedure('public.publish_hub_prune_versions(integer)') is not null then
    raise exception '공통 원문 멈춤: 새 객체가 이미 있습니다.' using errcode = 'check_violation';
  end if;
  if to_regclass('public.publish_hub_image_cleanup_quota') is null
     or to_regprocedure('public.publish_hub_image_cleanup_used_today()') is null then
    raise exception '공통 원문 멈춤: 사진 정리 안전장치 R2(20261210150000)가 먼저 있어야 합니다.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'publish_hub_items' and column_name in ('origin_channel', 'origin_ref', 'request_key'))
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'publish_hub_targets' and column_name in ('source_version', 'preview_source_hash')) then
    raise exception '공통 원문 멈춤: 더할 칸이 이미 있습니다.' using errcode = 'check_violation';
  end if;
  -- 바꿀 함수가 예상한 판인지(운영 CRLF 대비 줄끝 맞춤)
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_image_in_use(text)')) is distinct from 'f1018afa959235e112fb0c1a23e5af93'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_target_json(public.publish_hub_targets)')) is distinct from '2225e3964001334599c56a28d0fdc7b9'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_item_json(public.publish_hub_items)')) is distinct from '1214dea8e4413a6d993e227c66f91e26' then
    raise exception '공통 원문 멈춤: 바꿀 함수(사진 사용 판정·JSON)가 예상한 판이 아닙니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 1. 원문 출처·만들기 요청 키
-- ---------------------------------------------------------------------
alter table public.publish_hub_items
  add column origin_channel text not null default 'hub'
    check (origin_channel in ('hub', 'threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')),
  add column origin_ref text check (origin_ref is null or origin_ref ~ '^[A-Za-z0-9_-]{1,64}$'),
  add column request_key uuid;
alter table public.publish_hub_items
  add constraint publish_hub_items_origin_ref_kit check (origin_ref is null or origin_channel in ('threads', 'instagram', 'naver_blog', 'wordpress'));
create unique index publish_hub_items_request_key_uq on public.publish_hub_items (request_key) where request_key is not null;
create unique index publish_hub_items_origin_uq on public.publish_hub_items (origin_channel, origin_ref) where origin_ref is not null;

-- ---------------------------------------------------------------------
-- 2. 원문 버전
-- ---------------------------------------------------------------------
create table public.publish_hub_item_versions (
  item_id uuid not null references public.publish_hub_items (id) on delete restrict,
  version integer not null check (version >= 1),
  title text not null,
  body_html text not null,
  summary text not null,
  tags text[] not null,
  images jsonb not null,
  cover_index integer,
  link_url text,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (item_id, version)
);

-- 내용 지문: 보관처럼 판 번호만 오르고 내용이 같으면 지문도 같다(낡음 판정은 지문으로).
create or replace function public.publish_hub_content_hash(p_title text, p_body text, p_summary text, p_tags text[], p_images jsonb, p_cover integer, p_link text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(jsonb_build_object('title', p_title, 'body_html', p_body, 'summary', p_summary, 'tags', to_jsonb(p_tags),
                                                                 'images', p_images, 'cover_index', p_cover, 'link_url', p_link)::text, 'UTF8')), 'hex');
$$;
revoke all on function public.publish_hub_content_hash(text, text, text, text[], jsonb, integer, text) from public, anon, authenticated, service_role;

create or replace function public.publish_hub_item_versions_capture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.version <> old.version then
    -- 보관(publish_hub_archive_item)도 판 번호를 올리므로 그 판도 한 행(내용·지문은 앞 판과 같음). 판 번호마다 내용 행이 꼭 있다.
    insert into public.publish_hub_item_versions (item_id, version, title, body_html, summary, tags, images, cover_index, link_url, content_hash, created_by)
    values (new.id, new.version, new.title, new.body_html, new.summary, new.tags, new.images, new.cover_index, new.link_url,
            public.publish_hub_content_hash(new.title, new.body_html, new.summary, new.tags, new.images, new.cover_index, new.link_url), new.updated_by)
    on conflict (item_id, version) do nothing;
  elsif new.title is distinct from old.title or new.body_html is distinct from old.body_html or new.summary is distinct from old.summary
     or new.tags is distinct from old.tags or new.images is distinct from old.images or new.cover_index is distinct from old.cover_index
     or new.link_url is distinct from old.link_url then
    -- 내용이 바뀌면 반드시 버전도 오른다(버전 없는 수정은 옛 버전 기록을 거짓으로 만듦).
    raise exception 'publish_hub_items content change must bump version' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger publish_hub_item_versions_capture after insert or update on public.publish_hub_items
  for each row execute function public.publish_hub_item_versions_capture();
revoke all on function public.publish_hub_item_versions_capture() from public, anon, authenticated, service_role;

-- 버전·보관 미리보기 보호: 고치기 금지, 지우기는 정리 함수(설정 표시)만, 비우기 금지
create or replace function public.publish_hub_history_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% cannot be truncated', tg_table_name using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' then
    raise exception '% rows are immutable', tg_table_name using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' and coalesce(pg_catalog.current_setting('publish_hub.history_prune', true), '') <> 'on' then
    raise exception '% rows are deleted only by the prune function', tg_table_name using errcode = 'check_violation';
  end if;
  return old;
end;
$$;
create trigger publish_hub_item_versions_guard before update or delete on public.publish_hub_item_versions
  for each row execute function public.publish_hub_history_guard();
create trigger publish_hub_item_versions_no_truncate before truncate on public.publish_hub_item_versions
  for each statement execute function public.publish_hub_history_guard();

-- 기존 원문은 지금 내용을 지금 버전으로 한 번 채운다
insert into public.publish_hub_item_versions (item_id, version, title, body_html, summary, tags, images, cover_index, link_url, content_hash, created_by, created_at)
select i.id, i.version, i.title, i.body_html, i.summary, i.tags, i.images, i.cover_index, i.link_url,
       public.publish_hub_content_hash(i.title, i.body_html, i.summary, i.tags, i.images, i.cover_index, i.link_url), i.updated_by, i.updated_at
  from public.publish_hub_items i;

-- 낡음: 초안·키트 글이 쓴 판의 내용 지문이 지금 판과 다를 때(판 번호만 오른 보관은 낡음 아님)
create or replace function public.publish_hub_is_stale(p_item_id uuid, p_version integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select a.content_hash <> b.content_hash
                     from public.publish_hub_item_versions a, public.publish_hub_items i, public.publish_hub_item_versions b
                    where a.item_id = p_item_id and a.version = p_version and i.id = p_item_id and b.item_id = i.id and b.version = i.version),
                  p_version < (select i.version from public.publish_hub_items i where i.id = p_item_id), false);
$$;
revoke all on function public.publish_hub_is_stale(uuid, integer) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. 채널 초안의 원문 버전·출발 지문
-- ---------------------------------------------------------------------
alter table public.publish_hub_targets
  add column source_version integer check (source_version is null or source_version >= 1),
  add column preview_source_hash text check (preview_source_hash is null or preview_source_hash ~ '^[0-9a-f]{64}$');

create or replace function public.publish_hub_preview_hash(p jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(coalesce(p, '{}'::jsonb)::text, 'UTF8')), 'hex');
$$;
revoke all on function public.publish_hub_preview_hash(jsonb) from public, anon, authenticated, service_role;

-- 처음 넣을 때(옛 save_target 포함) 비어 있으면 지금 원문 버전과 미리보기 지문으로 채운다.
create or replace function public.publish_hub_targets_source_init()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source_version is null then
    select i.version into new.source_version from public.publish_hub_items i where i.id = new.item_id;
  end if;
  if new.preview_source_hash is null then
    new.preview_source_hash := public.publish_hub_preview_hash(new.preview);
  end if;
  return new;
end;
$$;
create trigger publish_hub_targets_source_init before insert on public.publish_hub_targets
  for each row execute function public.publish_hub_targets_source_init();
revoke all on function public.publish_hub_targets_source_init() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. 갱신 전 미리보기 보관
-- ---------------------------------------------------------------------
create table public.publish_hub_target_revisions (
  target_id uuid not null references public.publish_hub_targets (id) on delete cascade,
  revision integer not null check (revision >= 1),
  preview jsonb not null check (jsonb_typeof(preview) = 'object' and pg_column_size(preview) <= 131072),
  source_version integer,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (target_id, revision)
);
create trigger publish_hub_target_revisions_guard before update or delete on public.publish_hub_target_revisions
  for each row execute function public.publish_hub_history_guard();
create trigger publish_hub_target_revisions_no_truncate before truncate on public.publish_hub_target_revisions
  for each statement execute function public.publish_hub_history_guard();

-- ---------------------------------------------------------------------
-- 5. 키트 글 연결
-- ---------------------------------------------------------------------
create table public.publish_hub_kit_links (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.publish_hub_items (id) on delete restrict,
  channel text not null check (channel in ('threads', 'instagram', 'naver_blog', 'wordpress')),
  kit_post_id text not null check (kit_post_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  source_version integer not null check (source_version >= 1),
  owner_user_id uuid not null references auth.users (id),
  request_key uuid not null,
  direction text not null check (direction in ('captured', 'created')),
  -- captured: 키트 원본 사진 [{source_url, path, sha256, size}] 순서 그대로. created: 원문 사진 중 고른 번호(0부터, 순서대로)
  source_images jsonb not null default '[]'::jsonb check (jsonb_typeof(source_images) = 'array' and jsonb_array_length(source_images) <= 10),
  image_choice integer[] not null default '{}' check (cardinality(image_choice) <= 10),
  created_at timestamptz not null default now(),
  unique (channel, kit_post_id),
  unique (request_key)
);

alter table public.publish_hub_item_versions enable row level security;
alter table public.publish_hub_target_revisions enable row level security;
alter table public.publish_hub_kit_links enable row level security;
revoke all on table public.publish_hub_item_versions from public, anon, authenticated, service_role;
revoke all on table public.publish_hub_target_revisions from public, anon, authenticated, service_role;
revoke all on table public.publish_hub_kit_links from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. 사진 사용 판정: 보관 미리보기(되돌리기 가능)도 본다. 옛 원문 버전은 보지 않는다(보기 전용, 정리 뒤 사진이 없을 수 있음).
--    그래서 버전 지우기는 사진 판정에 영향이 없다(경쟁 없음).
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_image_in_use(p_path text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.publish_hub_items i where exists (select 1 from public.publish_hub_image_paths(i.images) x where x = p_path))
      or exists (select 1 from public.publish_hub_targets t where exists (select 1 from public.publish_hub_image_paths(t.preview) x where x = p_path))
      or exists (select 1 from public.publish_hub_target_revisions r where exists (select 1 from public.publish_hub_image_paths(r.preview) x where x = p_path))
$$;

-- JSON: 칸 더하기만(기존 칸 그대로)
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
    'published_at', t.published_at, 'version', t.version, 'updated_at', t.updated_at,
    'source_version', t.source_version,
    'latest_version', (select i.version from public.publish_hub_items i where i.id = t.item_id),
    'stale', t.source_version is not null and public.publish_hub_is_stale(t.item_id, t.source_version),
    'edited', t.preview_source_hash is distinct from public.publish_hub_preview_hash(t.preview));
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
    'created_by', i.created_by, 'created_at', i.created_at, 'updated_at', i.updated_at, 'archived_at', i.archived_at,
    'origin_channel', i.origin_channel, 'origin_ref', i.origin_ref);
$$;

-- ---------------------------------------------------------------------
-- 7. 원문 저장(새 이름). 검사·사진 확인(R2 공유 잠금)·감사는 기존 publish_hub_save_item에 맡기고,
--    만들기 요청 키 멱등과 출처만 더한다. 버전 행은 트리거.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_save_source(
  p_actor_id uuid,
  p_item_id uuid,
  p_expected_version integer,
  p_request_key uuid,
  p_origin_channel text,
  p_origin_ref text,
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
  v_item public.publish_hub_items%rowtype;
  v_r jsonb;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_item_id is null then
    if p_request_key is null then
      return public.publish_hub_fail('INVALID_INPUT', '새 원문에는 요청 키가 필요합니다.');
    end if;
    if p_origin_channel is null or p_origin_channel not in ('hub', 'threads', 'instagram', 'naver_blog', 'tistory', 'wordpress') then
      return public.publish_hub_fail('INVALID_INPUT', '처음 작성한 채널이 올바르지 않습니다.');
    end if;
    if p_origin_ref is not null and (p_origin_channel not in ('threads', 'instagram', 'naver_blog', 'wordpress') or p_origin_ref !~ '^[A-Za-z0-9_-]{1,64}$') then
      return public.publish_hub_fail('INVALID_INPUT', '키트 글 번호가 올바르지 않습니다.');
    end if;
    -- 같은 키 요청은 차례로(동시 저장에서도 원문 하나)
    perform pg_advisory_xact_lock(hashtextextended('publish_hub_source:' || p_request_key::text, 0));
    select * into v_item from public.publish_hub_items i where i.request_key = p_request_key;
    if found then
      if v_item.origin_channel = p_origin_channel and v_item.origin_ref is not distinct from p_origin_ref and v_item.created_by = p_actor_id then
        return jsonb_build_object('ok', true, 'replayed', true, 'item', public.publish_hub_item_json(v_item));
      end if;
      return public.publish_hub_fail('REQUEST_KEY_REUSED', '같은 요청 키가 다른 원문에 쓰였습니다.');
    end if;
    if p_origin_ref is not null then
      perform pg_advisory_xact_lock(hashtextextended('publish_hub_origin:' || p_origin_channel || ':' || p_origin_ref, 0));
      if exists (select 1 from public.publish_hub_items i where i.origin_channel = p_origin_channel and i.origin_ref = p_origin_ref) then
        return public.publish_hub_fail('LINK_EXISTS', '이 키트 글로 만든 원문이 이미 있습니다.');
      end if;
    end if;
    v_r := public.publish_hub_save_item(p_actor_id, null, null, p_title, p_body_html, p_summary, p_tags, p_images, p_cover_index, p_link_url);
    if not coalesce((v_r ->> 'ok')::boolean, false) then
      return v_r;
    end if;
    update public.publish_hub_items
       set origin_channel = p_origin_channel, origin_ref = p_origin_ref, request_key = p_request_key
     where id = (v_r -> 'item' ->> 'id')::uuid
    returning * into v_item;
    return jsonb_build_object('ok', true, 'replayed', false, 'item', public.publish_hub_item_json(v_item));
  end if;
  -- 고치기: 요청 키·출처는 바꾸지 않는다(멱등은 기존 expected_version).
  if p_request_key is not null or p_origin_ref is not null then
    return public.publish_hub_fail('INVALID_INPUT', '고칠 때는 요청 키와 키트 글 번호를 비워 주세요.');
  end if;
  return public.publish_hub_save_item(p_actor_id, p_item_id, p_expected_version, p_title, p_body_html, p_summary, p_tags, p_images, p_cover_index, p_link_url);
end;
$$;

-- 글자 → 문단 HTML(키트 글은 글자뿐인 경우)
create or replace function public.publish_hub_text_to_html(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(string_agg('<p>' || replace(replace(replace(replace(l, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;') || '</p>', '' order by n), '')
    from regexp_split_to_table(coalesce(p, ''), E'\\r?\\n') with ordinality s(l, n)
   where btrim(l) <> '';
$$;
create or replace function public.publish_hub_first_line(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(left(btrim((select l from regexp_split_to_table(coalesce(p, ''), E'\\r?\\n') with ordinality s(l, n) where btrim(l) <> '' order by n limit 1)), 200), ''), '제목 없음');
$$;
-- HTML → 글자(키트 글로 보낼 때)
create or replace function public.publish_hub_html_to_text(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(replace(replace(replace(replace(replace(
           regexp_replace(regexp_replace(coalesce(p, ''), '<\s*(br|/p|/div|/li|/h[1-6])\s*/?>', E'\n', 'gi'), '<[^>]*>', '', 'g'),
           '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'), E'\n ');
$$;
revoke all on function public.publish_hub_text_to_html(text) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_first_line(text) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_html_to_text(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 8. 키트 글 → 원문(한 트랜잭션: 키트 글·사진 읽기 + 원문 + 버전 + 연결). 키트 글은 고치지 않는다.
--    사진(검수 지적 1·2): 키트 사진 목록은 이 함수가 키트 DB 행에서 직접 읽는다. 서버는 그 목록 순서대로 허브 보관함에 복사한 결과
--    p_source_images [{source_url, path, sha256, size}]를 넘기고, 아래가 모두 맞을 때만 저장한다(하나라도 다르면 쓰기 0).
--      - source_url 목록 = DB에서 읽은 키트 사진 주소 목록(순서·개수 같음)
--      - path = hub/<md5(request_key || ':' || 순번)>.<jpg|png|webp|gif> (요청마다 정해진 이름, 재시도는 같은 이름)
--      - 허브 보관함에 그 객체가 있고 크기가 size와 같음
--    같은 요청 키 재시도는 저장해 둔 source_images와 같을 때만 같은 원문을 돌려준다(다르면 REQUEST_KEY_REUSED).
--    서버는 복사 때 이미 있는 객체의 sha256·크기·형식이 원본과 다르면 덮지 않고 IMAGE_CHANGED로 멈춘다(DB 호출 0).
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_kit_image_urls(p_actor_id uuid, p_channel text, p_kit_post_id text)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v text[];
  v_found boolean := false;
begin
  -- 글이 없거나 남의 글이면 null, 동영상 글은 지원하지 않음 표시('!video')
  if p_channel = 'threads' then
    if p_kit_post_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
    select true, case when p.video_filename is not null then array['!video']
                      when p.image_url is not null then array[p.image_url] else '{}'::text[] end
      into v_found, v from public.threads_posts p where p.id = p_kit_post_id::uuid and p.user_id = p_actor_id;
  elsif p_channel = 'instagram' then
    if p_kit_post_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
    select true, case when p.post_type = 'card_news'
                      then array_remove(array[p.cover_image_url], null)
                           || coalesce((select array_agg(s.image_url order by s.slide_order) from public.insta_post_slides s where s.post_id = p.id and s.image_url is not null), '{}')
                      else array_remove(array[p.image_url], null) end
      into v_found, v from public.insta_posts p where p.id = p_kit_post_id::uuid and p.user_id = p_actor_id;
  elsif p_channel = 'naver_blog' then
    if p_kit_post_id !~ '^[0-9]{1,18}$' then return null; end if;
    select true, coalesce((select array_agg(m[1] order by n) from regexp_matches(coalesce(p.content, ''), '<img[^>]*?\ssrc="([^"]+)"', 'gi') with ordinality x(m, n)), '{}')
      into v_found, v from public.blog_posts p where p.id = p_kit_post_id::bigint and p.user_id = p_actor_id;
  elsif p_channel = 'wordpress' then
    if p_kit_post_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
    select true,
      case when exists (
        select 1 from regexp_matches(p.html, '<img[^>]*?\ssrc="([^"]+)"', 'gi') m
        where not exists (select 1 from jsonb_array_elements(p.images) image
                           where image ->> 'status' = 'done' and image ->> 'url' = m[1])
      ) then array['!unsupported']
      else coalesce((select array_agg(image ->> 'url' order by n)
                       from jsonb_array_elements(p.images) with ordinality x(image, n)
                      where image ->> 'status' = 'done'), '{}') end
      into v_found, v from public.wba_posts p
      where p.id = p_kit_post_id::uuid and p.user_id = p_actor_id and p.platform = 'wordpress';
  end if;
  if not coalesce(v_found, false) then return null; end if;
  return v;
end;
$$;
revoke all on function public.publish_hub_kit_image_urls(uuid, text, text) from public, anon, authenticated, service_role;
-- 서버가 복사 전에 목록을 받는 읽기 전용 함수(승인 관리자 확인)
create or replace function public.publish_hub_get_kit_post_images(p_actor_id uuid, p_channel text, p_kit_post_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v text[];
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'wordpress') or p_kit_post_id is null or p_kit_post_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    return public.publish_hub_fail('INVALID_INPUT', '키트 채널과 글 번호가 올바르지 않습니다.');
  end if;
  v := public.publish_hub_kit_image_urls(p_actor_id, p_channel, p_kit_post_id);
  if v is null then return public.publish_hub_fail('NOT_FOUND', '키트 글을 찾을 수 없습니다.'); end if;
  if v = array['!video'] then return public.publish_hub_fail('IMAGE_SOURCE_UNSUPPORTED', '동영상 글은 원문으로 옮길 수 없습니다.'); end if;
  if v = array['!unsupported'] then return public.publish_hub_fail('IMAGE_SOURCE_UNSUPPORTED', '키트 보관함 밖의 사진은 원문으로 옮길 수 없습니다.'); end if;
  if cardinality(v) > 10 then return public.publish_hub_fail('IMAGE_LIMIT', '사진이 10장을 넘는 글은 원문으로 옮길 수 없습니다.'); end if;
  return jsonb_build_object('ok', true, 'image_urls', to_jsonb(v));
end;
$$;

create or replace function public.publish_hub_capture_kit_post(
  p_actor_id uuid,
  p_channel text,
  p_kit_post_id text,
  p_request_key uuid,
  p_source_images jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_body text;
  v_summary text := '';
  v_tags text[] := '{}';
  v_urls text[];
  v_src jsonb := coalesce(p_source_images, 'null'::jsonb);
  v_e jsonb;
  v_n integer := 0;
  v_images jsonb := '[]'::jsonb;
  v_item public.publish_hub_items%rowtype;
  v_link public.publish_hub_kit_links%rowtype;
  v_r jsonb;
  v_detail text;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'wordpress') then
    return public.publish_hub_fail('INVALID_INPUT', '키트 채널이 올바르지 않습니다.');
  end if;
  if p_kit_post_id is null or p_kit_post_id !~ '^[A-Za-z0-9_-]{1,64}$' or p_request_key is null or jsonb_typeof(v_src) <> 'array' then
    return public.publish_hub_fail('INVALID_INPUT', '키트 글 번호·요청 키·사진 목록이 필요합니다.');
  end if;
  -- 같은 키트 글은 차례로(다른 요청 키 두 개가 와도 연결은 하나)
  perform pg_advisory_xact_lock(hashtextextended('publish_hub_origin:' || p_channel || ':' || p_kit_post_id, 0));
  select * into v_link from public.publish_hub_kit_links l where l.request_key = p_request_key;
  if found then
    if v_link.direction = 'captured' and v_link.channel = p_channel and v_link.kit_post_id = p_kit_post_id
       and v_link.owner_user_id = p_actor_id and v_link.source_images = v_src then
      select * into v_item from public.publish_hub_items i where i.id = v_link.item_id;
      return jsonb_build_object('ok', true, 'replayed', true, 'item', public.publish_hub_item_json(v_item));
    end if;
    return public.publish_hub_fail('REQUEST_KEY_REUSED', '같은 요청 키가 다른 글이나 다른 사진에 쓰였습니다.');
  end if;
  if exists (select 1 from public.publish_hub_items i where i.origin_channel = p_channel and i.origin_ref = p_kit_post_id) then
    return public.publish_hub_fail('LINK_EXISTS', '이 키트 글로 만든 원문이 이미 있습니다.');
  end if;
  v_urls := public.publish_hub_kit_image_urls(p_actor_id, p_channel, p_kit_post_id);
  if v_urls is null then
    return public.publish_hub_fail('NOT_FOUND', '키트 글을 찾을 수 없습니다.');
  end if;
  if v_urls = array['!video'] then
    return public.publish_hub_fail('IMAGE_SOURCE_UNSUPPORTED', '동영상 글은 원문으로 옮길 수 없습니다.');
  end if;
  if v_urls = array['!unsupported'] then
    return public.publish_hub_fail('IMAGE_SOURCE_UNSUPPORTED', '키트 보관함 밖의 사진은 원문으로 옮길 수 없습니다.');
  end if;
  if cardinality(v_urls) > 10 then
    return public.publish_hub_fail('IMAGE_LIMIT', '사진이 10장을 넘는 글은 원문으로 옮길 수 없습니다.');
  end if;
  if jsonb_array_length(v_src) <> cardinality(v_urls) then
    return public.publish_hub_fail('SOURCE_MISMATCH', '키트 글의 사진이 그 사이 바뀌었습니다. 다시 불러온 뒤 해 주세요.');
  end if;
  for v_e in select e from jsonb_array_elements(v_src) e loop
    v_n := v_n + 1;
    if jsonb_typeof(v_e) <> 'object' or (select count(*) from jsonb_object_keys(v_e)) <> 4
       or v_e ->> 'source_url' is distinct from v_urls[v_n] then
      return public.publish_hub_fail('SOURCE_MISMATCH', '키트 글의 사진이 그 사이 바뀌었습니다. 다시 불러온 뒤 해 주세요.');
    end if;
    if (v_e ->> 'path') is null or (v_e ->> 'path') !~ ('^hub/' || md5(p_request_key::text || ':' || v_n) || '\.(jpg|png|webp|gif)$')
       or (v_e ->> 'sha256') is null or (v_e ->> 'sha256') !~ '^[0-9a-f]{64}$'
       or jsonb_typeof(v_e -> 'size') <> 'number' or (v_e ->> 'size') !~ '^[1-9][0-9]{0,9}$' then
      return public.publish_hub_fail('INVALID_INPUT', '옮긴 사진 정보가 올바르지 않습니다.');
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'publish-hub' and o.name = v_e ->> 'path'
                    and (o.metadata ->> 'size') = (v_e ->> 'size')) then
      return public.publish_hub_fail('IMAGE_IMPORT_FAILED', '옮긴 사진이 보관함에 없거나 크기가 다릅니다. 다시 해 주세요.');
    end if;
    v_images := v_images || jsonb_build_array(jsonb_build_object('path', v_e ->> 'path', 'alt', ''));
  end loop;
  if p_channel = 'threads' then
    select public.publish_hub_first_line(p.content), public.publish_hub_text_to_html(p.content) into v_title, v_body
      from public.threads_posts p where p.id = p_kit_post_id::uuid and p.user_id = p_actor_id;
  elsif p_channel = 'instagram' then
    select public.publish_hub_first_line(p.caption), public.publish_hub_text_to_html(p.caption), coalesce(p.hashtags, '{}') into v_title, v_body, v_tags
      from public.insta_posts p where p.id = p_kit_post_id::uuid and p.user_id = p_actor_id;
  elsif p_channel = 'wordpress' then
    select left(btrim(p.title), 200), regexp_replace(p.html, '<img[^>]*>', '', 'gi'), left(btrim(coalesce(p.excerpt, '')), 300), p.tags
      into v_title, v_body, v_summary, v_tags
      from public.wba_posts p where p.id = p_kit_post_id::uuid and p.user_id = p_actor_id and p.platform = 'wordpress';
  else
    -- 본문의 img는 원문 사진 목록(같은 순서)으로 옮기고 본문에서는 뺀다(채널 변환이 채널 규칙대로 다시 넣음)
    select left(btrim(p.title), 200), regexp_replace(coalesce(p.content, ''), '<img[^>]*>', '', 'gi'), left(btrim(coalesce(p.excerpt, '')), 300)
      into v_title, v_body, v_summary
      from public.blog_posts p where p.id = p_kit_post_id::bigint and p.user_id = p_actor_id;
  end if;
  v_r := public.publish_hub_save_source(p_actor_id, null, null, p_request_key, p_channel, p_kit_post_id,
           v_title, v_body, v_summary, v_tags, v_images,
           case when jsonb_array_length(v_images) > 0 then 0 else null end, null);
  if not coalesce((v_r ->> 'ok')::boolean, false) then
    -- 실패면 이 함수 안에서 쓴 것이 없게 예외로 되돌린다(원문만 남는 중간 상태 금지)
    raise exception using errcode = 'P0001', message = 'publish_hub_capture:' || (v_r ->> 'code'), detail = coalesce(v_r ->> 'message', '');
  end if;
  insert into public.publish_hub_kit_links (item_id, channel, kit_post_id, source_version, owner_user_id, request_key, direction, source_images)
  values ((v_r -> 'item' ->> 'id')::uuid, p_channel, p_kit_post_id, (v_r -> 'item' ->> 'version')::integer, p_actor_id, p_request_key, 'captured', v_src);
  return v_r;
exception
  when raise_exception then
    if sqlerrm like 'publish_hub_capture:%' then
      get stacked diagnostics v_detail = pg_exception_detail;
      return public.publish_hub_fail(substr(sqlerrm, 21), coalesce(nullif(v_detail, ''), '원문을 저장하지 못했습니다.'));
    end if;
    raise;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. 원문 버전 → 키트 글(한 트랜잭션: 키트 글 + 연결).
--    사진(검수 지적 5): 원문 사진은 그대로 두고, 키트 글에 넣을 사진을 p_image_choice(원문 사진 번호, 0부터, 넣을 순서)로 꼭 고른다.
--      null = 아직 안 고름 → 원문에 사진이 있으면 IMAGE_CHOICE_REQUIRED. 빈 배열 = 사진 없이(명시).
--      채널 한도: 쓰레드 1, 인스타 1(피드. 카드뉴스는 다음 단계), 네이버블로그 10. 넘으면 IMAGE_LIMIT(조용히 빼지 않음).
--    p_image_urls는 서버가 고른 사진을 그 순서대로 허브 보관함에서 그 키트 보관함으로 복사한 공개 주소.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_create_kit_post(
  p_actor_id uuid,
  p_item_id uuid,
  p_version integer,
  p_channel text,
  p_request_key uuid,
  p_image_choice integer[],
  p_image_urls text[],
  p_wordpress_html text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_v public.publish_hub_item_versions%rowtype;
  v_link public.publish_hub_kit_links%rowtype;
  v_urls text[] := coalesce(p_image_urls, '{}'::text[]);
  v_bucket text;
  v_text text;
  v_post text;
  v_html text;
  v_u text;
  v_alts text[];
  v_wp_images jsonb;
  v_max integer;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'wordpress') or p_request_key is null or p_item_id is null or p_version is null then
    return public.publish_hub_fail('INVALID_INPUT', '원문·버전·채널·요청 키가 필요합니다.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('publish_hub_kitpost:' || p_request_key::text, 0));
  select * into v_link from public.publish_hub_kit_links l where l.request_key = p_request_key;
  if found then
    if v_link.direction = 'created' and v_link.item_id = p_item_id and v_link.channel = p_channel and v_link.source_version = p_version
       and v_link.owner_user_id = p_actor_id and v_link.image_choice = coalesce(p_image_choice, '{}') then
      return jsonb_build_object('ok', true, 'replayed', true, 'channel', v_link.channel, 'kit_post_id', v_link.kit_post_id, 'source_version', v_link.source_version);
    end if;
    return public.publish_hub_fail('REQUEST_KEY_REUSED', '같은 요청 키가 다른 글에 쓰였습니다.');
  end if;
  if exists (select 1 from public.publish_hub_items i where i.id = p_item_id and i.archived_at is not null) then
    return public.publish_hub_fail('ARCHIVED', '보관한 원문입니다.');
  end if;
  select * into v_v from public.publish_hub_item_versions v where v.item_id = p_item_id and v.version = p_version;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문 버전을 찾을 수 없습니다.');
  end if;
  if p_image_choice is null then
    if jsonb_array_length(v_v.images) > 0 then
      return public.publish_hub_fail('IMAGE_CHOICE_REQUIRED', '이 글에 넣을 사진을 골라 주세요(사진 없이도 고를 수 있습니다).');
    end if;
  elsif exists (select 1 from unnest(p_image_choice) c where c is null or c < 0 or c >= jsonb_array_length(v_v.images))
     or cardinality(p_image_choice) <> (select count(distinct c) from unnest(p_image_choice) c) then
    return public.publish_hub_fail('INVALID_INPUT', '고른 사진 번호가 올바르지 않습니다.');
  end if;
  v_max := (case when p_channel in ('naver_blog', 'wordpress') then 10 else 1 end);
  if cardinality(coalesce(p_image_choice, '{}')) > v_max then
    return public.publish_hub_fail('IMAGE_LIMIT', (case when v_max = 10 then '사진은 10장까지입니다.' else '이 채널 글에는 사진을 한 장만 넣을 수 있습니다. 한 장을 골라 주세요.' end));
  end if;
  v_bucket := case p_channel when 'threads' then 'post-images' when 'instagram' then 'insta-post-images'
                             when 'wordpress' then 'wba-images' else 'blog-post-images' end;
  if cardinality(v_urls) <> cardinality(coalesce(p_image_choice, '{}')) then
    return public.publish_hub_fail('IMAGE_COUNT_MISMATCH', '고른 사진 수와 옮긴 사진 수가 다릅니다.');
  end if;
  foreach v_u in array v_urls loop
    if v_u is null or v_u !~ ('^https://[^[:space:]/]+/storage/v1/object/public/' || v_bucket || '/[A-Za-z0-9][A-Za-z0-9_./-]*$') or char_length(v_u) > 600 or v_u ~ '(^|/)\.\.?(/|$)' then
      return public.publish_hub_fail('IMAGE_SOURCE_UNSUPPORTED', '키트 보관함 사진 주소가 아닙니다.');
    end if;
  end loop;
  v_text := btrim(v_v.title || E'\n\n' || public.publish_hub_html_to_text(v_v.body_html));
  if p_channel = 'threads' then
    insert into public.threads_posts (user_id, content, image_url, status)
    values (p_actor_id, v_text, v_urls[1], 'draft') returning id::text into v_post;
  elsif p_channel = 'instagram' then
    insert into public.insta_posts (user_id, caption, hashtags, image_url, status, post_type)
    values (p_actor_id, v_text, v_v.tags, v_urls[1], 'draft', 'feed') returning id::text into v_post;
  elsif p_channel = 'wordpress' then
    if p_wordpress_html is null then
      return public.publish_hub_fail('INVALID_INPUT', '워드프레스용 원문 본문을 준비하지 못했습니다.');
    end if;
    if exists (
      select 1 from unnest(v_urls) with ordinality x(url, n)
       where not exists (
        select 1 from public.publish_hub_kit_copies c
        join storage.objects o on o.bucket_id = c.bucket and o.name = c.path
        where c.bucket = 'wba-images' and c.owner_user_id = p_actor_id and c.request_key = p_request_key
          and c.purpose = 'kit_post' and c.source_path = v_v.images -> p_image_choice[n] ->> 'path'
          and c.path ~ ('^hub-copy/' || p_actor_id::text || '/' || md5(p_request_key::text || ':' || n) || '\.(jpg|png|webp|gif)$')
          and c.path = split_part(url, '/storage/v1/object/public/wba-images/', 2)
       )
    ) then
      return public.publish_hub_fail('IMAGE_IMPORT_FAILED', '워드프레스 보관함에서 옮긴 사진을 찾지 못했습니다.');
    end if;
    select coalesce(array_agg(coalesce(v_v.images -> c ->> 'alt', '') order by n), '{}')
      into v_alts from unnest(coalesce(p_image_choice, '{}')) with ordinality x(c, n);
    select coalesce(jsonb_agg(jsonb_build_object('slot', case when n = 1 then 'featured' else 'section-' || (n - 1) end,
          'section', case when n = 1 then null else n - 1 end, 'prompt', '', 'alt', v_alts[n], 'status', 'done',
          'url', url, 'path', split_part(url, '/storage/v1/object/public/wba-images/', 2)) order by n), '[]'::jsonb)
      into v_wp_images from unnest(v_urls) with ordinality x(url, n);
    v_html := p_wordpress_html || coalesce((select string_agg('<p><img src="' || url || '" alt="' ||
      replace(replace(replace(replace(v_alts[n], '&', '&amp;'), '"', '&quot;'), '<', '&lt;'), '>', '&gt;') || '"></p>', '' order by n)
      from unnest(v_urls) with ordinality x(url, n) where n > 1), '');
    if char_length(v_html) > 300000 then
      return public.publish_hub_fail('INVALID_INPUT', '워드프레스 원고 본문은 300,000자까지입니다.');
    end if;
    insert into public.wba_posts (user_id, platform, title, excerpt, html, tags, images, status)
    values (p_actor_id, 'wordpress', v_v.title, nullif(v_v.summary, ''), v_html, v_v.tags, v_wp_images, 'draft')
    returning id::text into v_post;
  else
    -- 고른 순서대로 본문 끝에, alt는 원문 사진 alt(이스케이프)
    select coalesce(array_agg(coalesce(v_v.images -> c ->> 'alt', '') order by n), '{}') into v_alts from unnest(coalesce(p_image_choice, '{}')) with ordinality x(c, n);
    v_html := v_v.body_html || coalesce((select string_agg('<p><img src="' || u || '" alt="' || replace(replace(replace(replace(v_alts[n], '&', '&amp;'), '"', '&quot;'), '<', '&lt;'), '>', '&gt;') || '"></p>', '' order by n)
                                           from unnest(v_urls) with ordinality x(u, n)), '');
    insert into public.blog_posts (user_id, title, excerpt, content)
    values (p_actor_id, v_v.title, nullif(v_v.summary, ''), v_html) returning id::text into v_post;
  end if;
  insert into public.publish_hub_kit_links (item_id, channel, kit_post_id, source_version, owner_user_id, request_key, direction, image_choice)
  values (p_item_id, p_channel, v_post, p_version, p_actor_id, p_request_key, 'created', coalesce(p_image_choice, '{}'));
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.kit_post_create', 'publish_hub_item', p_item_id::text, jsonb_build_object('channel', p_channel, 'version', p_version));
  return jsonb_build_object('ok', true, 'replayed', false, 'channel', p_channel, 'kit_post_id', v_post, 'source_version', p_version);
end;
$$;

-- ---------------------------------------------------------------------
-- 10. 원문 → 채널 초안(허브 줄). 미리보기는 서버가 그 버전에서 만든 것. 이미 있으면 그 줄을 그대로 돌려준다.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_create_target_from_source(
  p_actor_id uuid,
  p_item_id uuid,
  p_source_version integer,
  p_platform text,
  p_preview jsonb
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
    return public.publish_hub_fail('ARCHIVED', '보관한 원문입니다.');
  end if;
  select * into v_t from public.publish_hub_targets t where t.item_id = p_item_id and t.platform = p_platform;
  if found then
    return jsonb_build_object('ok', true, 'replayed', true, 'target', public.publish_hub_target_json(v_t));
  end if;
  if p_source_version is null or p_source_version <> v_item.version then
    return public.publish_hub_fail('VERSION_CONFLICT', '원문이 그 사이 바뀌었습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  if public.publish_hub_new_image_missing(v_preview) then
    return public.publish_hub_fail('IMAGE_MISSING', '올리지 않았거나 지워진 사진이 있습니다.');
  end if;
  insert into public.publish_hub_targets (item_id, platform, preview, created_by, source_version, preview_source_hash)
  values (p_item_id, p_platform, v_preview, p_actor_id, p_source_version, public.publish_hub_preview_hash(v_preview))
  returning * into v_t;
  return jsonb_build_object('ok', true, 'replayed', false, 'target', public.publish_hub_target_json(v_t));
end;
$$;

-- ---------------------------------------------------------------------
-- 11. 최신 원문으로 갱신(사용자가 고를 때만). 판 번호(expected_version)·원문 버전 재확인, 손으로 고친 초안은 확인 뒤에만.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_refresh_target(
  p_actor_id uuid,
  p_target_id uuid,
  p_expected_target_version integer,
  p_expected_source_version integer,
  p_preview jsonb,
  p_overwrite_confirmed boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_item public.publish_hub_items%rowtype;
  v_preview jsonb := coalesce(p_preview, '{}'::jsonb);
  v_rev integer;
  v_keys text[];
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_overwrite_confirmed is null then
    return public.publish_hub_fail('INVALID_INPUT', '덮어쓰기 확인 값이 필요합니다.');
  end if;
  if jsonb_typeof(v_preview) <> 'object' or pg_column_size(v_preview) > 131072 then
    return public.publish_hub_fail('INVALID_INPUT', '미리보기 내용이 올바르지 않거나 너무 깁니다.');
  end if;
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '초안을 찾을 수 없습니다.');
  end if;
  select * into v_item from public.publish_hub_items i where i.id = v_t.item_id for update;
  if v_item.archived_at is not null then
    return public.publish_hub_fail('ARCHIVED', '보관한 원문입니다.');
  end if;
  if v_t.status not in ('draft', 'failed', 'cancelled') then
    return public.publish_hub_fail('TARGET_LOCKED', '보내는 중이거나 이미 처리된 초안은 갱신할 수 없습니다.');
  end if;
  -- 두 판 번호는 초안·원문 줄을 모두 잠근(for update) 뒤 확인한다. 하나라도 다르면 쓰기 0.
  if p_expected_target_version is null or p_expected_target_version <> v_t.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  if p_expected_source_version is null or p_expected_source_version <> v_item.version then
    return public.publish_hub_fail('VERSION_CONFLICT', '원문이 그 사이 바뀌었습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  if v_t.preview_source_hash is distinct from public.publish_hub_preview_hash(v_t.preview) and not p_overwrite_confirmed then
    -- 칸 이름은 고정 목록(다섯 채널 미리보기 칸)만, 그 밖은 'other' 하나로(화면 문구 고정용)
    select coalesce(array_agg(distinct case when k in ('title', 'content_html', 'excerpt', 'tags', 'images', 'featured_index', 'caption', 'text', 'image') then k else 'other' end), '{}') into v_keys
      from (select key k from jsonb_each(v_t.preview) union select key from jsonb_each(v_preview)) ks
     where (v_t.preview -> k) is distinct from (v_preview -> k);
    select coalesce(array_agg(k order by k), '{}') into v_keys from unnest(v_keys) k;
    return jsonb_build_object('ok', false, 'code', 'NEEDS_CONFIRM', 'message', '손으로 고친 내용이 최신 원문으로 바뀝니다. 확인한 뒤 다시 눌러 주세요.',
                              'changed_keys', to_jsonb(v_keys), 'target_version', v_t.version, 'source_version', v_item.version);
  end if;
  if public.publish_hub_new_image_missing(v_preview) then
    return public.publish_hub_fail('IMAGE_MISSING', '올리지 않았거나 지워진 사진이 있습니다.');
  end if;
  select coalesce(max(r.revision), 0) + 1 into v_rev from public.publish_hub_target_revisions r where r.target_id = v_t.id;
  insert into public.publish_hub_target_revisions (target_id, revision, preview, source_version, created_by)
  values (v_t.id, v_rev, v_t.preview, v_t.source_version, p_actor_id);
  perform pg_catalog.set_config('publish_hub.history_prune', 'on', true);
  delete from public.publish_hub_target_revisions r where r.target_id = v_t.id and r.revision <= v_rev - 10;
  perform pg_catalog.set_config('publish_hub.history_prune', '', true);
  update public.publish_hub_targets
     set preview = v_preview,
         source_version = p_expected_source_version,
         preview_source_hash = public.publish_hub_preview_hash(v_preview),
         status = case when v_t.final_attempts > v_t.resend_approvals then v_t.status else 'draft' end,
         error_code = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_code else null end,
         error_message = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_message else null end,
         version = version + 1, updated_at = now()
   where id = v_t.id
  returning * into v_t;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.target_refresh', 'publish_hub_target', v_t.id::text, jsonb_build_object('source_version', p_expected_source_version, 'revision', v_rev));
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t), 'saved_revision', v_rev);
end;
$$;

-- ---------------------------------------------------------------------
-- 12. 조회
-- ---------------------------------------------------------------------
-- 넘기기: 앞 쪽 마지막 줄의 (updated_at, id)를 커서로 받는다(둘 다 비우면 첫 쪽). 다음 커서는 next_cursor(없으면 null).
create or replace function public.publish_hub_list_sources(p_actor_id uuid, p_limit integer, p_query text, p_cursor_updated_at timestamptz, p_cursor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
  v_list jsonb;
  v_last jsonb;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_limit is null or p_limit not between 1 and 100 then
    return public.publish_hub_fail('INVALID_INPUT', '목록 수는 1~100입니다.');
  end if;
  if (p_cursor_updated_at is null) <> (p_cursor_id is null) then
    return public.publish_hub_fail('INVALID_INPUT', '넘기기 커서는 두 값을 함께 보내 주세요.');
  end if;
  select coalesce(jsonb_agg(x.j order by x.updated_at desc, x.id desc), '[]'::jsonb) into v_list
      from (
        select i.id, i.updated_at, jsonb_build_object(
          'id', i.id, 'title', i.title, 'version', i.version, 'origin_channel', i.origin_channel,
          'image_count', jsonb_array_length(i.images), 'updated_at', i.updated_at,
          'targets', coalesce((select jsonb_agg(jsonb_build_object('platform', t.platform, 'status', t.status, 'source_version', t.source_version,
                                                                   'stale', t.source_version is not null and public.publish_hub_is_stale(i.id, t.source_version)) order by t.platform)
                                 from public.publish_hub_targets t where t.item_id = i.id), '[]'::jsonb),
          -- 키트 글 번호(초안 열기 링크)는 지금 관리자 본인 글일 때만 준다: 연결 소유자가 본인이고, 그 글이 지금도 있고 본인 것(publish_hub_kit_image_urls 기준).
          -- 남의 연결·지워진 글의 연결은 채널·판만(초안 있음 표시용). 같은 채널 본인 연결이 여럿이면 뒤(최신)가 앞선다.
          'kit_posts', coalesce((select jsonb_agg(jsonb_build_object('channel', l.channel, 'source_version', l.source_version,
                                                                     'stale', public.publish_hub_is_stale(i.id, l.source_version))
                                                  || case when l.owner_user_id = p_actor_id
                                                          then case when public.publish_hub_kit_image_urls(p_actor_id, l.channel, l.kit_post_id) is not null
                                                                    then jsonb_build_object('kit_post_id', l.kit_post_id, 'mine', true) else '{}'::jsonb end
                                                          else '{}'::jsonb end
                                                  order by l.created_at, l.id)
                                   from public.publish_hub_kit_links l where l.item_id = i.id), '[]'::jsonb)) j
          from public.publish_hub_items i
         where i.archived_at is null
           and (v_q is null or strpos(lower(i.title), lower(v_q)) > 0)
           and (p_cursor_id is null or (i.updated_at, i.id) < (p_cursor_updated_at, p_cursor_id))
         order by i.updated_at desc, i.id desc
         limit p_limit + 1
      ) x;
  -- 한 줄 더 읽어 다음 쪽이 있는지 본다
  if jsonb_array_length(v_list) > p_limit then
    v_list := v_list - p_limit;
    v_last := v_list -> (p_limit - 1);
    return jsonb_build_object('ok', true, 'sources', v_list,
                              'next_cursor', jsonb_build_object('updated_at', v_last -> 'updated_at', 'id', v_last -> 'id'));
  end if;
  return jsonb_build_object('ok', true, 'sources', v_list, 'next_cursor', null);
end;
$$;

-- 키트 글 → 연결된 원문(키트 화면 띠). 없으면 linked=false.
create or replace function public.publish_hub_get_kit_link(p_actor_id uuid, p_channel text, p_kit_post_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_l public.publish_hub_kit_links%rowtype;
  v_item public.publish_hub_items%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'wordpress') or p_kit_post_id is null or p_kit_post_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    return public.publish_hub_fail('INVALID_INPUT', '키트 채널과 글 번호가 올바르지 않습니다.');
  end if;
  -- 편집 띠 소유권(검수 msg_b9a3d256f0cb): 키트 글이 이 관리자 것일 때만 연결을 본다. 판정은 사진 목록·원문 저장과 같은 함수
  -- (세 채널 표의 user_id = p_actor_id). 없는 글과 남의 글은 구분하지 않고 NOT_FOUND, 원문 정보는 하나도 내지 않는다.
  if public.publish_hub_kit_image_urls(p_actor_id, p_channel, p_kit_post_id) is null then
    return public.publish_hub_fail('NOT_FOUND', '키트 글을 찾을 수 없습니다.');
  end if;
  select * into v_l from public.publish_hub_kit_links l where l.channel = p_channel and l.kit_post_id = p_kit_post_id;
  if not found then
    return jsonb_build_object('ok', true, 'linked', false);
  end if;
  select * into v_item from public.publish_hub_items i where i.id = v_l.item_id;
  return jsonb_build_object('ok', true, 'linked', true, 'item_id', v_item.id, 'title', v_item.title,
                            'source_version', v_l.source_version, 'latest_version', v_item.version,
                            'stale', public.publish_hub_is_stale(v_item.id, v_l.source_version), 'origin', v_item.origin_channel = p_channel and v_item.origin_ref = p_kit_post_id,
                            'archived', v_item.archived_at is not null);
end;
$$;

-- 보관한 이전 초안(최근 10개) 목록
create or replace function public.publish_hub_list_target_revisions(p_actor_id uuid, p_target_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if not exists (select 1 from public.publish_hub_targets t where t.id = p_target_id) then
    return public.publish_hub_fail('NOT_FOUND', '초안을 찾을 수 없습니다.');
  end if;
  return jsonb_build_object('ok', true, 'revisions', coalesce((
    select jsonb_agg(jsonb_build_object('revision', r.revision, 'source_version', r.source_version, 'preview', r.preview,
                                        'created_by', r.created_by, 'created_at', r.created_at) order by r.revision desc)
      from public.publish_hub_target_revisions r where r.target_id = p_target_id), '[]'::jsonb));
end;
$$;

-- 이전 초안으로 되돌리기. 지금 미리보기도 보관하고, 되돌린 내용은 "손으로 고친 것"으로 본다(다음 갱신 때 확인 필요).
create or replace function public.publish_hub_restore_target_revision(p_actor_id uuid, p_target_id uuid, p_revision integer, p_expected_target_version integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_r public.publish_hub_target_revisions%rowtype;
  v_rev integer;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '초안을 찾을 수 없습니다.');
  end if;
  if exists (select 1 from public.publish_hub_items i where i.id = v_t.item_id and i.archived_at is not null) then
    return public.publish_hub_fail('ARCHIVED', '보관한 원문입니다.');
  end if;
  if v_t.status not in ('draft', 'failed', 'cancelled') then
    return public.publish_hub_fail('TARGET_LOCKED', '보내는 중이거나 이미 처리된 초안은 되돌릴 수 없습니다.');
  end if;
  if p_expected_target_version is null or p_expected_target_version <> v_t.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  select * into v_r from public.publish_hub_target_revisions r where r.target_id = p_target_id and r.revision = p_revision;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '보관한 초안을 찾을 수 없습니다.');
  end if;
  if public.publish_hub_new_image_missing(v_r.preview) then
    return public.publish_hub_fail('IMAGE_MISSING', '보관한 초안의 사진이 지워졌습니다.');
  end if;
  select coalesce(max(r.revision), 0) + 1 into v_rev from public.publish_hub_target_revisions r where r.target_id = v_t.id;
  insert into public.publish_hub_target_revisions (target_id, revision, preview, source_version, created_by)
  values (v_t.id, v_rev, v_t.preview, v_t.source_version, p_actor_id);
  perform pg_catalog.set_config('publish_hub.history_prune', 'on', true);
  delete from public.publish_hub_target_revisions r where r.target_id = v_t.id and r.revision <= v_rev - 10;
  perform pg_catalog.set_config('publish_hub.history_prune', '', true);
  update public.publish_hub_targets
     set preview = v_r.preview,
         source_version = v_r.source_version,
         preview_source_hash = null,
         status = case when v_t.final_attempts > v_t.resend_approvals then v_t.status else 'draft' end,
         error_code = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_code else null end,
         error_message = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_message else null end,
         version = version + 1, updated_at = now()
   where id = v_t.id
  returning * into v_t;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.target_restore', 'publish_hub_target', v_t.id::text, jsonb_build_object('restored', p_revision, 'saved_revision', v_rev));
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t), 'saved_revision', v_rev);
end;
$$;

create or replace function public.publish_hub_get_source(p_actor_id uuid, p_item_id uuid, p_version integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
  v_v public.publish_hub_item_versions%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_item from public.publish_hub_items i where i.id = p_item_id;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
  end if;
  select * into v_v from public.publish_hub_item_versions v where v.item_id = p_item_id and v.version = coalesce(p_version, v_item.version);
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문 버전을 찾을 수 없습니다.');
  end if;
  return jsonb_build_object('ok', true,
    'item', public.publish_hub_item_json(v_item),
    'content', jsonb_build_object('version', v_v.version, 'title', v_v.title, 'body_html', v_v.body_html, 'summary', v_v.summary,
                                  'tags', to_jsonb(v_v.tags), 'images', v_v.images, 'cover_index', v_v.cover_index, 'link_url', v_v.link_url,
                                  'created_by', v_v.created_by, 'created_at', v_v.created_at),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'created_at', v.created_at, 'created_by', v.created_by) order by v.version desc)
                            from public.publish_hub_item_versions v where v.item_id = p_item_id), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- 13. 버전 정리(매일 정리가 사진 후보를 고르기 전에 부름). 사진 정리와 같은 배타 잠금 안에서.
--     남기는 것: 원문마다 최신 20개, 초안·키트 연결·보관 미리보기가 쓰는 버전.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_prune_versions(p_limit integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'publish_hub_prune_versions: 개수는 1~500' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(4242, 1);
  perform pg_catalog.set_config('publish_hub.history_prune', 'on', true);
  with ranked as (
    select v.item_id, v.version, row_number() over (partition by v.item_id order by v.version desc) rn
      from public.publish_hub_item_versions v
  ), doomed as (
    select r.item_id, r.version from ranked r
     where r.rn > 20
       and not exists (select 1 from public.publish_hub_targets t where t.item_id = r.item_id and t.source_version = r.version)
       and not exists (select 1 from public.publish_hub_kit_links l where l.item_id = r.item_id and l.source_version = r.version)
       and not exists (select 1 from public.publish_hub_target_revisions x join public.publish_hub_targets t on t.id = x.target_id
                        where t.item_id = r.item_id and x.source_version = r.version)
     order by r.item_id, r.version
     limit p_limit
  )
  delete from public.publish_hub_item_versions v using doomed d where v.item_id = d.item_id and v.version = d.version;
  get diagnostics v_n = row_count;
  perform pg_catalog.set_config('publish_hub.history_prune', '', true);
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------
-- 14. 권한: 서버(service_role)만 실행
-- ---------------------------------------------------------------------
revoke all on function public.publish_hub_history_guard() from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_save_source(uuid, uuid, integer, uuid, text, text, text, text, text, text[], jsonb, integer, text) from public, anon, authenticated;
revoke all on function public.publish_hub_capture_kit_post(uuid, text, text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.publish_hub_create_kit_post(uuid, uuid, integer, text, uuid, integer[], text[], text) from public, anon, authenticated;
revoke all on function public.publish_hub_create_target_from_source(uuid, uuid, integer, text, jsonb) from public, anon, authenticated;
revoke all on function public.publish_hub_refresh_target(uuid, uuid, integer, integer, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.publish_hub_list_sources(uuid, integer, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_get_source(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.publish_hub_get_kit_link(uuid, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_get_kit_post_images(uuid, text, text) from public, anon, authenticated;
revoke all on function public.publish_hub_list_target_revisions(uuid, uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_restore_target_revision(uuid, uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.publish_hub_prune_versions(integer) from public, anon, authenticated;
grant execute on function public.publish_hub_save_source(uuid, uuid, integer, uuid, text, text, text, text, text, text[], jsonb, integer, text) to service_role;
grant execute on function public.publish_hub_capture_kit_post(uuid, text, text, uuid, jsonb) to service_role;
grant execute on function public.publish_hub_create_kit_post(uuid, uuid, integer, text, uuid, integer[], text[], text) to service_role;
grant execute on function public.publish_hub_create_target_from_source(uuid, uuid, integer, text, jsonb) to service_role;
grant execute on function public.publish_hub_refresh_target(uuid, uuid, integer, integer, jsonb, boolean) to service_role;
grant execute on function public.publish_hub_list_sources(uuid, integer, text, timestamptz, uuid) to service_role;
grant execute on function public.publish_hub_get_source(uuid, uuid, integer) to service_role;
grant execute on function public.publish_hub_get_kit_link(uuid, text, text) to service_role;
grant execute on function public.publish_hub_get_kit_post_images(uuid, text, text) to service_role;
grant execute on function public.publish_hub_list_target_revisions(uuid, uuid) to service_role;
grant execute on function public.publish_hub_restore_target_revision(uuid, uuid, integer, integer) to service_role;
grant execute on function public.publish_hub_prune_versions(integer) to service_role;
commit;
