-- APPLY(한 트랜잭션) — 20261204150000_kit_instagram_tables + 저장소 버킷 2개·insta-post-images 정책 4개 (CC-FRONT-01, 2026-12-04)
-- 운영 적용은 Codex-master만. 먼저 PRECHECK.sql 한 줄 결과를 확인한다. 중간에 실패하면 전부 되돌아가고, 이미 적용된 DB에서는 시작 검사에서 멈춘다.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $pre$
begin
  if to_regprocedure('private.is_distribution_admin()') is null then raise exception 'precheck: private.is_distribution_admin() missing'; end if;
  if to_regprocedure('public.set_updated_at()') is null then raise exception 'precheck: public.set_updated_at() missing'; end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then raise exception 'precheck: storage schema missing'; end if;
  if exists (select 1 from unnest(array['insta_accounts', 'insta_posts', 'insta_post_slides', 'insta_candidates', 'insta_member_scheduler', 'cns_member_scheduler', 'insta_newsblur_accounts', 'insta_member_platform_accounts', 'insta_integration_catalog', 'insta_work_inbox', 'insta_member_watch_accounts', 'cns_projects', 'cns_templates', 'cns_insta_posts']) as t(name) where to_regclass('public.' || name) is not null) then
    raise exception 'precheck: already applied (insta tables exist)';
  end if;
  if exists (select 1 from storage.buckets where id in ('cardnews-images', 'insta-post-images')) then
    raise exception 'precheck: already applied (buckets exist)';
  end if;
end
$pre$;

-- ===== 20261204150000_kit_instagram_tables.sql 본문(바이트 그대로) =====
-- ============================================================================
-- 인스타 자동화 키트 v1.11 그대로 이식 — 표·버킷 (FRONT, 2026-12-04)
-- 배정: Claude-master msg_1d2d60864f1e, 공통 배정서 MASTER-KITS-AS-IS-PORT-20261204-CC-MASTER-01.md
-- 원본: Insta_Auto_Posting_Kit_v1.11 KIT/schema.sql + upgrade-20261019-cronjob.sql + upgrade-20261022-published-at.sql
--       + 코드만 쓰고 schema.sql에 없는 표(cns_*, work_inbox, member_platform_accounts, integration_catalog,
--         member_watch_accounts)는 키트 코드가 읽고 쓰는 열 그대로 정의.
-- 바꾼 것(배정서 2·3항)
--   * 키트 가입·구독 표(profiles·programs·subscriptions·user_program_access·member_grades·usage_logs·notices),
--     user_api_keys는 만들지 않는다 — 사이트 관리자 판정·암호화 키 저장소를 쓴다.
--   * 키트 플랫폼 공용 표는 채널 접두어로 따로: newsblur_accounts → insta_newsblur_accounts,
--     member_platform_accounts → insta_member_platform_accounts, integration_catalog → insta_integration_catalog,
--     work_inbox → insta_work_inbox, member_watch_accounts → insta_member_watch_accounts. cns_* 는 이름 그대로.
--   * RLS: 키트 "본인만"(auth.uid() = user_id) → "관리자이면서 본인만"(private.is_distribution_admin() and auth.uid() = user_id).
--   * 토큰·비밀번호 열(access_token·refresh_token·password)은 열 이름 그대로, 값은 서버가 사이트
--     encryptCredential 봉투(앞머리 'enc:v1:')로 넣는다. 이 열이 있는 표는 authenticated 권한 0(서버만 읽음).
--   * 기존 사이트 객체(public.is_admin, public.set_updated_at)는 재사용만, 재정의 없음.
-- 운영 DB 적용은 하지 않는다(PRECHECK/APPLY/ROLLBACK은 결과 문서, 반영은 Codex-master).
-- ============================================================================

-- ---------------------------------------------------------------- 인스타 계정(키트 insta_accounts)
create table if not exists public.insta_accounts (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  ig_user_id text not null,
  ig_username text,
  page_id text,
  access_token text not null,
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  auth_method text not null default 'facebook_login',
  constraint insta_accounts_user_unique unique (user_id),
  constraint insta_accounts_auth_method_check check (auth_method = any (array['facebook_login','instagram_login']::text[]))
);

-- ---------------------------------------------------------------- 게시글·슬라이드·후보
create table if not exists public.insta_posts (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  caption text not null,
  hashtags text[] not null default '{}'::text[],
  image_url text,
  status text not null default 'draft',
  scheduled_at timestamptz,
  ig_media_id text,
  ig_permalink text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  post_type text not null default 'feed',
  cover_image_url text,
  published_at timestamptz,
  constraint insta_posts_post_type_check check (post_type = any (array['feed','card_news']::text[])),
  constraint insta_posts_status_check check (status = any (array['draft','scheduled','publishing','published','failed']::text[]))
);

create table if not exists public.insta_post_slides (
  id uuid not null default gen_random_uuid() primary key,
  post_id uuid not null references public.insta_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  slide_order integer not null,
  source_paragraph text,
  image_prompt text,
  image_url text,
  image_urls text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insta_post_slides_order_unique unique (post_id, slide_order)
);

create table if not exists public.insta_candidates (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null,
  source_input text not null,
  title text not null,
  caption text not null,
  hashtags text[] not null default '{}'::text[],
  keywords text[] not null default '{}'::text[],
  status text not null default 'collected',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insta_candidates_source_type_check check (source_type = any (array['http','rss','perplexity']::text[])),
  constraint insta_candidates_status_check check (status = any (array['collected','used']::text[]))
);

-- ---------------------------------------------------------------- 예약 실행(키트 upgrade-20261019-cronjob)
create table if not exists public.insta_member_scheduler (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mode text not null default 'cronjob' check (mode in ('vercel', 'cronjob')),
  token_hash text not null unique,
  cronjob_job_id bigint,
  active boolean not null default false,
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 카드뉴스 예약 실행(키트 cardnews/instagram/schedulerConfig.ts SCHEDULER_TABLE) — 원본은 AIMaster 공용 DB 표라 키트 SQL에 없음, insta_member_scheduler와 같은 모양
create table if not exists public.cns_member_scheduler (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mode text not null default 'cronjob' check (mode in ('vercel', 'cronjob')),
  token_hash text not null unique,
  cronjob_job_id bigint,
  active boolean not null default false,
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- 키트 플랫폼 공용 표 → 인스타 전용
create table if not exists public.insta_newsblur_accounts (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  username text not null,
  password text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.insta_member_platform_accounts (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  external_id text not null,
  username text,
  access_token text not null,
  refresh_token text,
  token_expires_at timestamptz,
  refresh_expires_at timestamptz,
  granted_scopes text[] not null default '{}'::text[],
  auth_method text,
  app_ref text,
  extra jsonb not null default '{}'::jsonb,
  needs_reconnect boolean not null default false,
  connected_via text,
  is_default boolean not null default false,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint insta_member_platform_accounts_unique unique (user_id, platform, external_id),
  constraint insta_member_platform_accounts_platform_check check (platform = any (array['threads','instagram','youtube','kakao','naver_login']::text[]))
);

create table if not exists public.insta_integration_catalog (
  key text primary key,
  label text,
  connect_program_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.insta_work_inbox (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source_slug text not null,
  target_slug text not null default 'insta',
  kind text not null default 'post',
  title text not null,
  body_md text not null default '',
  data jsonb not null default '{}'::jsonb,
  source_url text,
  created_at timestamptz not null default now(),
  imported_at timestamptz,
  imported_ref text
);

create table if not exists public.insta_member_watch_accounts (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  handle text not null,
  created_at timestamptz not null default now(),
  constraint insta_member_watch_accounts_unique unique (user_id, platform, handle)
);

-- ---------------------------------------------------------------- 카드뉴스 스튜디오(cns_*)
create table if not exists public.cns_projects (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cns_templates (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  style jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 게시 기록: 회원 본인만 읽기, 쓰기는 서버 코드만(키트 lib/cardnews/instagram/posts.ts 주석). 30일 뒤 서버가 지움.
create table if not exists public.cns_insta_posts (
  id uuid not null default gen_random_uuid() primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.cns_projects(id) on delete set null,
  title text not null default '',
  caption text not null default '',
  image_paths text[] not null default '{}'::text[],
  page_count integer not null default 0,
  status text not null default 'scheduled',
  scheduled_at timestamptz,
  published_at timestamptz,
  permalink text,
  ig_username text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists insta_posts_user_idx on public.insta_posts (user_id, created_at desc);
create index if not exists insta_posts_due_idx on public.insta_posts (status, scheduled_at) where status = 'scheduled';
create index if not exists insta_candidates_user_idx on public.insta_candidates (user_id, created_at desc);
create index if not exists cns_projects_user_idx on public.cns_projects (user_id, updated_at desc);
create index if not exists cns_insta_posts_due_idx on public.cns_insta_posts (status, scheduled_at) where status = 'scheduled';
create index if not exists insta_work_inbox_user_idx on public.insta_work_inbox (user_id, created_at desc);

-- ---------------------------------------------------------------- updated_at (사이트 set_updated_at 재사용)
do $$
declare t text;
begin
  foreach t in array array['insta_accounts','insta_posts','insta_post_slides','insta_candidates','insta_member_scheduler','cns_member_scheduler',
                           'insta_newsblur_accounts','insta_member_platform_accounts','cns_projects','cns_insta_posts']
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- RLS·권한
do $$
declare t text;
begin
  foreach t in array array['insta_accounts','insta_posts','insta_post_slides','insta_candidates','insta_member_scheduler','cns_member_scheduler',
                           'insta_newsblur_accounts','insta_member_platform_accounts','insta_integration_catalog',
                           'insta_work_inbox','insta_member_watch_accounts','cns_projects','cns_templates','cns_insta_posts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- 사이트 규칙(tests/domain/schema-sync): 표 전체 SELECT 권한을 주지 않고 열 단위로만 준다. 아래 반복문은 각 표의
-- 열 목록(information_schema)으로 열 단위 GRANT를 만든다. DELETE는 열 단위가 없어 표 단위.
-- 관리자 본인 행 읽기·쓰기(키트가 로그인 세션 클라이언트로 다루는 표)
do $$
declare t text; c text;
begin
  foreach t in array array['insta_posts','insta_post_slides','insta_candidates','insta_work_inbox',
                           'insta_member_watch_accounts','cns_projects','cns_templates']
  loop
    select string_agg(quote_ident(column_name::text), ', ' order by ordinal_position) into c
      from information_schema.columns where table_schema = 'public' and table_name = t;
    execute format('grant select (%s), insert (%s), update (%s) on public.%I to authenticated', c, c, c, t);
    execute format('grant delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_own', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select private.is_distribution_admin()) and (select auth.uid()) = user_id) with check ((select private.is_distribution_admin()) and (select auth.uid()) = user_id)', t || '_admin_own', t);
  end loop;
end $$;

-- 관리자 본인 행 읽기만(쓰기는 서버): 예약 실행 상태·게시 기록. 예약 실행 토큰 해시(token_hash)는 읽기 권한에서도 뺀다.
do $$
declare t text; c text;
begin
  foreach t in array array['insta_member_scheduler','cns_member_scheduler','cns_insta_posts']
  loop
    select string_agg(quote_ident(column_name::text), ', ' order by ordinal_position) into c
      from information_schema.columns where table_schema = 'public' and table_name = t and column_name::text <> 'token_hash';
    execute format('grant select (%s) on public.%I to authenticated', c, t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_own_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.is_distribution_admin()) and (select auth.uid()) = user_id)', t || '_admin_own_read', t);
  end loop;
end $$;

-- 연결 항목 목록: 관리자 읽기만
grant select (key, label, connect_program_url, created_at) on public.insta_integration_catalog to authenticated;
drop policy if exists insta_integration_catalog_admin_read on public.insta_integration_catalog;
create policy insta_integration_catalog_admin_read on public.insta_integration_catalog for select to authenticated using ((select private.is_distribution_admin()));

-- insta_accounts·insta_newsblur_accounts·insta_member_platform_accounts: 토큰·비밀번호 열이 있어 authenticated 권한 0(서버 서비스 키만).

insert into public.insta_integration_catalog (key, label, connect_program_url) values
  ('instagram', 'Instagram', '/admin/automation/instagram/settings'),
  ('threads', 'Threads', '/admin/automation/threads')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- 저장소 버킷
-- 버킷 2개(cardnews-images, insta-post-images)와 insta-post-images의 storage.objects 정책 4개는 운영 작업으로만 만든다
-- (supabase/operations/insta-v111/APPLY.sql 끝부분, 20261116120000 25행 관례). 시험용 DB에는 storage 스키마가 없다.
-- cardnews-images: 서버(서비스 키)와 서버가 발급한 서명 업로드 주소로만 올리므로 정책 없음(공개 읽기는 버킷 public).
-- insta-post-images: 키트가 로그인 세션으로 "회원id/파일" 경로에 올리고 지우므로 승인 관리자 본인 폴더만 허용.

-- ---------------------------------------------------------------------------
-- 운영 전용: Storage bucket 2개와 insta-post-images 정책 4개(migration에는 넣지 않음)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('cardnews-images', 'cardnews-images', true, 10485760, array['image/png','image/jpeg','image/webp']),
  ('insta-post-images', 'insta-post-images', true, 10485760, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

-- 키트 KIT/schema.sql 250~258행의 본인 폴더 정책을 사이트 승인 관리자로 좁혔다(to public → 읽기만 public, 쓰기는 authenticated).
drop policy if exists insta_post_images_public_read on storage.objects;
create policy insta_post_images_public_read on storage.objects for select to public
  using (bucket_id = 'insta-post-images');
drop policy if exists insta_post_images_admin_insert on storage.objects;
create policy insta_post_images_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'insta-post-images' and private.is_distribution_admin()
    and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists insta_post_images_admin_update on storage.objects;
create policy insta_post_images_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'insta-post-images' and private.is_distribution_admin()
    and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'insta-post-images' and private.is_distribution_admin()
    and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists insta_post_images_admin_delete on storage.objects;
create policy insta_post_images_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'insta-post-images' and private.is_distribution_admin()
    and (storage.foldername(name))[1] = (select auth.uid())::text);
-- ===== 운영 전용 부분 끝 =====

do $post$
declare t text; n int;
begin
  foreach t in array array['insta_accounts', 'insta_posts', 'insta_post_slides', 'insta_candidates', 'insta_member_scheduler', 'cns_member_scheduler', 'insta_newsblur_accounts', 'insta_member_platform_accounts', 'insta_integration_catalog', 'insta_work_inbox', 'insta_member_watch_accounts', 'cns_projects', 'cns_templates', 'cns_insta_posts'] loop
    if to_regclass('public.' || t) is null then raise exception 'postcheck: table % missing', t; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'postcheck: RLS off on %', t; end if;
    if has_table_privilege('anon', 'public.' || t, 'select') then raise exception 'postcheck: % opened to anon', t; end if;
  end loop;
  foreach t in array array['insta_accounts', 'insta_newsblur_accounts', 'insta_member_platform_accounts'] loop
    if has_any_column_privilege('authenticated', 'public.' || t, 'select') then raise exception 'postcheck: token table % readable by authenticated', t; end if;
  end loop;
  foreach t in array array['insta_member_scheduler', 'cns_member_scheduler'] loop
    if has_column_privilege('authenticated', 'public.' || t, 'token_hash', 'select') then raise exception 'postcheck: %.token_hash readable', t; end if;
  end loop;
  select count(*) into n from storage.buckets where id in ('cardnews-images', 'insta-post-images') and public;
  if n <> 2 then raise exception 'postcheck: buckets % of 2', n; end if;
  select count(*) into n from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'insta_post_images_%';
  if n <> 4 then raise exception 'postcheck: storage policies % of 4', n; end if;
end
$post$;
commit;
select 'kit_instagram_applied' as result;
