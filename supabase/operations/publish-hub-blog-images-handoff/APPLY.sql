-- 블로그 사진·인계 APPLY: migration 20261210170000_publish_hub_blog_images_handoff.sql 바이트 그대로를 한 트랜잭션으로. 앞 조건: 공통 원문(3번). 멈춤 검사는 migration 머리에 있음.
begin;
-- =====================================================================
-- 블로그 초안 사진·티스토리 인계·사진 사본 등록(Claude-backend, 2026-12-10)
-- 지시: Codex-master msg_cce45b596984. 앞 조건: 공통 원문(20261210160000).
--
-- 1. 사진 사본 등록표 publish_hub_kit_copies: 허브(비공개) 사진을 공개 보관함 hub-copy/<주인 번호>/…에 복사할 때
--    복사 전에 먼저 등록한다(주인·용도·원본 경로·sha256·크기). 등록 안 된 객체는 정리 후보가 되지 않는다(기존 사본 보호).
--    정리 후보 함수는 읽기만 한다(지우는 함수 없음). 키트 글·인계 묶음·초안이 가리키면 후보 아님.
-- 2. 티스토리 인계 묶음 publish_hub_handoffs: 발행기가 사람에게 넘길 제목·HTML(사진 공개 주소 포함)·태그를 남기고,
--    관리자가 복사했다는 기록(copied_at)을 남긴다. 발행 끝 표시는 기존 publish_hub_resolve_target(mark_published, 주소)로.
-- 3. 네이버 인계 결과 읽기: 키트 글의 인계 시각·입력 상태(사람 발행 원칙 그대로, 허브는 넘기기까지만).
--    티스토리 수동 발행 대기 목록 읽기(목록 칸만, 개수 제한 전에 거름).
-- 기존 함수·표는 바꾸지 않는다.
-- =====================================================================

do $guard$
begin
  if to_regclass('public.publish_hub_kit_copies') is not null or to_regclass('public.publish_hub_handoffs') is not null then
    raise exception '블로그 사진·인계 멈춤: 새 표가 이미 있습니다.' using errcode = 'check_violation';
  end if;
  if to_regclass('public.publish_hub_kit_links') is null or to_regprocedure('public.publish_hub_prune_versions(integer)') is null then
    raise exception '블로그 사진·인계 멈춤: 공통 원문(20261210160000)이 먼저 있어야 합니다.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'blog_posts' and column_name = 'extension_handoff_at') then
    raise exception '블로그 사진·인계 멈춤: blog_posts.extension_handoff_at이 없습니다.' using errcode = 'check_violation';
  end if;
  -- 바꾸는 함수는 공통 원문(R3) 본문 그대로여야 한다(CR 뺀 md5)
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_target_json(public.publish_hub_targets)')) is distinct from 'ef937b9c48607901c98a7d9f123ffa7a' then
    raise exception '블로그 사진·인계 멈춤: publish_hub_target_json 본문이 예상과 다릅니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 0. 초안 JSON에 archived(원문 보관 여부)를 더한다(화면이 서버 판정과 같은 기준으로 갱신 단추를 숨김)
-- ---------------------------------------------------------------------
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
    'archived', exists (select 1 from public.publish_hub_items i where i.id = t.item_id and i.archived_at is not null),
    'stale', t.source_version is not null and public.publish_hub_is_stale(t.item_id, t.source_version),
    'edited', t.preview_source_hash is distinct from public.publish_hub_preview_hash(t.preview));
$$;

-- ---------------------------------------------------------------------
-- 1. 사진 사본 등록표
-- ---------------------------------------------------------------------
create table public.publish_hub_kit_copies (
  bucket text not null check (bucket in ('blog-post-images', 'post-images', 'insta-post-images', 'wba-images')),
  path text not null check (path ~ '^hub-copy/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{32}\.(jpg|png|webp|gif)$'),
  owner_user_id uuid not null references auth.users (id),
  -- kit_post: 원문 → 키트 글(요청 키), blog: 네이버·티스토리 초안 발행(원본 경로마다 하나, 두 채널이 같이 씀)
  purpose text not null check (purpose in ('kit_post', 'blog')),
  source_path text not null check (source_path ~ '^hub/[0-9a-f]{32}\.(jpg|png|webp|gif)$'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size integer not null check (size > 0),
  request_key uuid,
  created_at timestamptz not null default now(),
  primary key (bucket, path),
  -- 경로 둘째 칸이 주인 번호(소유 확인)
  constraint publish_hub_kit_copies_owner_path check (split_part(path, '/', 2) = owner_user_id::text),
  constraint publish_hub_kit_copies_purpose_key check ((purpose = 'kit_post') = (request_key is not null))
);
create index publish_hub_kit_copies_created_idx on public.publish_hub_kit_copies (created_at);
alter table public.publish_hub_kit_copies enable row level security;
revoke all on table public.publish_hub_kit_copies from public, anon, authenticated, service_role;

-- 고치기 금지(등록은 사실 기록), 지우기는 아직 없음(정리 실행은 다음 단계에서 따로 승인)
create or replace function public.publish_hub_kit_copies_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'publish_hub_kit_copies cannot be truncated' using errcode = 'check_violation';
  end if;
  raise exception 'publish_hub_kit_copies rows are immutable' using errcode = 'check_violation';
end;
$$;
create trigger publish_hub_kit_copies_guard before update or delete on public.publish_hub_kit_copies
  for each row execute function public.publish_hub_kit_copies_guard();
create trigger publish_hub_kit_copies_no_truncate before truncate on public.publish_hub_kit_copies
  for each statement execute function public.publish_hub_kit_copies_guard();
revoke all on function public.publish_hub_kit_copies_guard() from public, anon, authenticated, service_role;

-- 복사 전에 등록. 같은 행이 이미 있으면 주인·용도·원본·sha256·크기가 모두 같을 때만 ok(재시도). 다르면 COPY_CONFLICT(복사하지 말 것).
create or replace function public.publish_hub_register_kit_copy(
  p_owner_id uuid,
  p_bucket text,
  p_path text,
  p_purpose text,
  p_source_path text,
  p_sha256 text,
  p_size integer,
  p_request_key uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.publish_hub_kit_copies%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_owner_id);
  begin
    insert into public.publish_hub_kit_copies (bucket, path, owner_user_id, purpose, source_path, sha256, size, request_key)
    values (p_bucket, p_path, p_owner_id, p_purpose, p_source_path, p_sha256, p_size, p_request_key)
    on conflict (bucket, path) do nothing;
  exception when check_violation or not_null_violation or invalid_text_representation then
    return public.publish_hub_fail('INVALID_INPUT', '사진 사본 정보가 올바르지 않습니다.');
  end;
  select * into v from public.publish_hub_kit_copies c where c.bucket = p_bucket and c.path = p_path;
  if v.owner_user_id <> p_owner_id or v.purpose <> p_purpose or v.source_path <> p_source_path or v.sha256 <> p_sha256 or v.size <> p_size
     or v.request_key is distinct from p_request_key then
    return public.publish_hub_fail('COPY_CONFLICT', '같은 이름의 사진 사본이 다른 내용으로 등록되어 있습니다.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. 티스토리 인계 묶음
-- ---------------------------------------------------------------------
create table public.publish_hub_handoffs (
  target_id uuid primary key references public.publish_hub_targets (id) on delete restrict,
  title text not null check (char_length(title) between 1 and 200),
  html text not null check (char_length(html) <= 200000),
  tags text[] not null default '{}',
  package_hash text not null check (package_hash ~ '^[0-9a-f]{64}$'),
  target_version integer not null,
  prepared_at timestamptz not null default now(),
  copied_at timestamptz,
  copied_by uuid references auth.users (id),
  copy_count integer not null default 0 check (copy_count >= 0)
);
alter table public.publish_hub_handoffs enable row level security;
revoke all on table public.publish_hub_handoffs from public, anon, authenticated, service_role;

create or replace function public.publish_hub_handoff_hash(p_title text, p_html text, p_tags text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(jsonb_build_object('title', p_title, 'html', p_html, 'tags', to_jsonb(p_tags))::text, 'UTF8')), 'hex');
$$;
revoke all on function public.publish_hub_handoff_hash(text, text, text[]) from public, anon, authenticated, service_role;

-- 발행기(임대 주인)만 남긴다. 같은 내용이면 그대로(복사 기록 유지), 내용이 바뀌면 새 묶음으로 바꾸고 복사 기록을 비운다.
create or replace function public.publish_hub_record_handoff(p_target_id uuid, p_worker text, p_title text, p_html text, p_tags text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_hash text;
  v_old public.publish_hub_handoffs%rowtype;
begin
  perform public.distribution_assert_worker_ref(p_worker);
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id for update;
  if not found or v_t.status <> 'publishing' or v_t.lease_owner is distinct from p_worker then
    return public.publish_hub_fail('LEASE_LOST', '임대가 끝났습니다.');
  end if;
  if v_t.platform <> 'tistory' then
    return public.publish_hub_fail('INVALID_INPUT', '티스토리 줄만 인계 묶음을 남깁니다.');
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 200 or p_html is null or char_length(p_html) > 200000 then
    return public.publish_hub_fail('INVALID_INPUT', '인계 묶음 내용이 올바르지 않습니다.');
  end if;
  v_hash := public.publish_hub_handoff_hash(p_title, p_html, coalesce(p_tags, '{}'));
  select * into v_old from public.publish_hub_handoffs h where h.target_id = p_target_id;
  if found and v_old.package_hash = v_hash then
    return jsonb_build_object('ok', true, 'package_hash', v_hash, 'changed', false);
  end if;
  insert into public.publish_hub_handoffs (target_id, title, html, tags, package_hash, target_version)
  values (p_target_id, p_title, p_html, coalesce(p_tags, '{}'), v_hash, v_t.version)
  on conflict (target_id) do update
    set title = excluded.title, html = excluded.html, tags = excluded.tags, package_hash = excluded.package_hash,
        target_version = excluded.target_version, prepared_at = now(), copied_at = null, copied_by = null;
  return jsonb_build_object('ok', true, 'package_hash', v_hash, 'changed', true);
end;
$$;

-- 관리자 읽기: 티스토리는 묶음·복사 기록·블로그 주소, 네이버는 키트 글 인계 결과
create or replace function public.publish_hub_get_handoff(p_actor_id uuid, p_target_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.publish_hub_targets%rowtype;
  v_h public.publish_hub_handoffs%rowtype;
  v_blog jsonb;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_t from public.publish_hub_targets t where t.id = p_target_id;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '발행 줄을 찾을 수 없습니다.');
  end if;
  if v_t.platform = 'tistory' then
    select * into v_h from public.publish_hub_handoffs h where h.target_id = p_target_id;
    return jsonb_build_object('ok', true, 'platform', 'tistory', 'status', v_t.status, 'target_version', v_t.version,
      'blog_url', (select s.tistory_blog_url from public.publish_hub_settings s limit 1),
      'package', case when v_h.target_id is null then null else jsonb_build_object(
        'title', v_h.title, 'html', v_h.html, 'tags', to_jsonb(v_h.tags), 'package_hash', v_h.package_hash,
        'prepared_at', v_h.prepared_at, 'copied_at', v_h.copied_at, 'copy_count', v_h.copy_count) end,
      'external_url', v_t.external_url);
  elsif v_t.platform = 'naver_blog' then
    if v_t.kit_ref is not null and v_t.kit_ref ~ '^[0-9]{1,18}$' then
      select jsonb_build_object('kit_post_id', b.id::text, 'handed_off_at', b.extension_handoff_at, 'input_status', b.naver_input_status,
                                'input_completed_at', b.naver_input_completed_at, 'input_error', left(b.naver_input_error, 300))
        into v_blog from public.blog_posts b where b.id = v_t.kit_ref::bigint;
    end if;
    return jsonb_build_object('ok', true, 'platform', 'naver_blog', 'status', v_t.status, 'target_version', v_t.version,
      'kit_post', v_blog, 'kit_post_missing', v_t.kit_ref is not null and v_blog is null, 'external_url', v_t.external_url);
  end if;
  return public.publish_hub_fail('INVALID_INPUT', '사람이 발행하는 줄(네이버·티스토리)만 인계 정보가 있습니다.');
end;
$$;

-- 관리자가 묶음을 복사했다는 기록. 지금 묶음의 지문과 같을 때만(그사이 새 묶음이면 CONFLICT).
create or replace function public.publish_hub_mark_handoff_copied(p_actor_id uuid, p_target_id uuid, p_package_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_h public.publish_hub_handoffs%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_h from public.publish_hub_handoffs h where h.target_id = p_target_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '인계 묶음이 없습니다. 먼저 발행을 눌러 묶음을 만들어 주세요.');
  end if;
  if p_package_hash is null or p_package_hash <> v_h.package_hash then
    return public.publish_hub_fail('CONFLICT', '그사이 새 묶음이 만들어졌습니다. 새로 불러와 다시 복사해 주세요.');
  end if;
  update public.publish_hub_handoffs
     set copied_at = now(), copied_by = p_actor_id, copy_count = copy_count + 1
   where target_id = p_target_id returning * into v_h;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.handoff_copied', 'publish_hub_target', p_target_id::text, jsonb_build_object('package_hash', v_h.package_hash, 'copy_count', v_h.copy_count));
  return jsonb_build_object('ok', true, 'copied_at', v_h.copied_at, 'copy_count', v_h.copy_count);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 사본 정리 후보(읽기만). 등록된 사본 중 최소 나이를 넘고 아무 데서도 가리키지 않는 것.
--    가리킴: 블로그 글 본문, 쓰레드·인스타 글 사진, 카드뉴스 슬라이드, 티스토리 인계 묶음,
--    blog 사본은 원본 허브 사진이 아직 네이버·티스토리 초안에 있으면(다시 발행 때 같은 사본을 씀) 후보 아님.
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_kit_copy_candidates(p_min_age_seconds integer, p_limit integer)
returns table (bucket text, path text, purpose text, owner_user_id uuid, size integer, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_min_age_seconds is null or p_min_age_seconds < 7 * 86400 or p_limit is null or p_limit not between 1 and 500 then
    raise exception 'publish_hub_kit_copy_candidates: 나이는 7일 이상, 개수는 1~500' using errcode = '22023';
  end if;
  return query
  select c.bucket, c.path, c.purpose, c.owner_user_id, c.size, c.created_at
    from public.publish_hub_kit_copies c
   where c.created_at < now() - make_interval(secs => p_min_age_seconds)
     and not exists (select 1 from public.blog_posts b where strpos(coalesce(b.content, ''), '/storage/v1/object/public/' || c.bucket || '/' || c.path) > 0)
     and not exists (select 1 from public.threads_posts t where strpos(coalesce(t.image_url, ''), '/' || c.bucket || '/' || c.path) > 0)
     and not exists (select 1 from public.insta_posts i where strpos(coalesce(i.image_url, '') || ' ' || coalesce(i.cover_image_url, ''), '/' || c.bucket || '/' || c.path) > 0)
     and not exists (select 1 from public.insta_post_slides s where strpos(coalesce(s.image_url, '') || ' ' || array_to_string(s.image_urls, ' '), '/' || c.bucket || '/' || c.path) > 0)
     and not (c.bucket = 'wba-images' and exists (
       select 1 from public.wba_posts p where p.images @> jsonb_build_array(jsonb_build_object('path', c.path))
         or strpos(p.html, '/storage/v1/object/public/wba-images/' || c.path) > 0
     ))
     and not exists (select 1 from public.publish_hub_handoffs h where strpos(h.html, '/' || c.bucket || '/' || c.path) > 0)
     and not (c.purpose = 'blog' and exists (select 1 from public.publish_hub_targets t
                                              where t.platform in ('naver_blog', 'tistory')
                                                and exists (select 1 from public.publish_hub_image_paths(t.preview) x where x = c.source_path)))
   order by c.created_at, c.bucket, c.path
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------
-- 3-2. 티스토리 수동 발행 대기 목록(읽기만). 상단 메뉴 '티스토리' 입구(Claude-front 12-11, Codex-master msg_7606e6614e83).
--   보관 안 한 원문의 티스토리 needs_human 줄을 개수 제한 전에 고른다(최신 원문 몇 건 밖의 대기도 빠지지 않음).
--   대기 시작 = 인계 묶음 prepared_at, 묶음이 아직 없으면 줄 updated_at. 오래 기다린 것부터, 같은 시각이면 줄 번호 순.
--   다음 목록은 (대기 시작, 줄 번호) 바로 뒤부터. 목록 칸(번호·제목·시각)만 돌려준다(본문·HTML·태그 없음).
-- ---------------------------------------------------------------------
create or replace function public.publish_hub_list_tistory_queue(p_actor_id uuid, p_limit integer, p_after_at timestamptz, p_after_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_total integer;
  v_more boolean;
  v_last jsonb;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    return public.publish_hub_fail('INVALID_INPUT', '목록 개수는 1에서 100 사이여야 합니다.');
  end if;
  if (p_after_at is null) <> (p_after_id is null) then
    return public.publish_hub_fail('INVALID_INPUT', '다음 목록 위치가 올바르지 않습니다.');
  end if;
  with q as (
    select t.id as target_id, i.id as item_id, i.title, coalesce(h.prepared_at, t.updated_at) as waiting_since, h.prepared_at, h.copied_at
      from public.publish_hub_targets t
      join public.publish_hub_items i on i.id = t.item_id
      left join public.publish_hub_handoffs h on h.target_id = t.id
     where t.platform = 'tistory' and t.status = 'needs_human' and i.archived_at is null and i.created_by = p_actor_id
  ), page as (
    select q.* from q
     where p_after_at is null or (q.waiting_since, q.target_id) > (p_after_at, p_after_id)
     order by q.waiting_since, q.target_id
     limit p_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('target_id', page.target_id, 'item_id', page.item_id, 'title', page.title,
           'waiting_since', page.waiting_since, 'prepared_at', page.prepared_at, 'copied_at', page.copied_at)
           order by page.waiting_since, page.target_id), '[]'::jsonb),
         (select count(*)::integer from q)
    into v_rows, v_total
    from page;
  v_more := jsonb_array_length(v_rows) > p_limit;
  if v_more then
    v_rows := v_rows - p_limit;
  end if;
  v_last := v_rows -> (jsonb_array_length(v_rows) - 1);
  return jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total,
    'next_cursor', case when v_more then jsonb_build_object('waiting_since', v_last -> 'waiting_since', 'target_id', v_last -> 'target_id') end);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 권한
-- ---------------------------------------------------------------------
revoke all on function public.publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_record_handoff(uuid, text, text, text, text[]) from public, anon, authenticated;
revoke all on function public.publish_hub_get_handoff(uuid, uuid) from public, anon, authenticated;
revoke all on function public.publish_hub_mark_handoff_copied(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.publish_hub_kit_copy_candidates(integer, integer) from public, anon, authenticated;
revoke all on function public.publish_hub_list_tistory_queue(uuid, integer, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.publish_hub_register_kit_copy(uuid, text, text, text, text, text, integer, uuid) to service_role;
grant execute on function public.publish_hub_record_handoff(uuid, text, text, text, text[]) to service_role;
grant execute on function public.publish_hub_get_handoff(uuid, uuid) to service_role;
grant execute on function public.publish_hub_mark_handoff_copied(uuid, uuid, text) to service_role;
grant execute on function public.publish_hub_kit_copy_candidates(integer, integer) to service_role;
grant execute on function public.publish_hub_list_tistory_queue(uuid, integer, timestamptz, uuid) to service_role;
commit;
