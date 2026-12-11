begin;
do $storage$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception '워드프레스 키트 적용 중단: 이미지 보관함 서비스를 확인해 주세요.';
  end if;
  if exists (select 1 from storage.buckets where id = 'wba-images') then
    raise exception '워드프레스 키트 적용 중단: wba-images 보관함이 이미 있습니다.';
  end if;
end
$storage$;

-- 워드프레스 키트 신규 적용 확인. 허브 연결과 기존 키 저장소를 쓴다.
do $guard$
begin
  if to_regclass('public.distribution_operator_api_keys') is null
     or to_regclass('public.publish_hub_settings') is null
     or to_regprocedure('public.publish_hub_live_gate(text)') is null then
    raise exception '워드프레스 키트 적용 중단: 발행 허브와 키 저장소가 필요합니다.';
  end if;
  if to_regclass('public.wba_posts') is not null
     or to_regclass('public.wba_collected_materials') is not null
     or to_regclass('public.wba_content_categories') is not null
     or to_regclass('public.wba_member_platform_accounts') is not null
     or to_regclass('public.wba_integration_catalog') is not null
     or to_regprocedure('public.wba_edit_collected_materials(uuid,jsonb)') is not null
     or to_regprocedure('public.wba_cleanup()') is not null then
    raise exception '워드프레스 키트 적용 중단: 키트 표 또는 함수가 이미 있습니다.';
  end if;
end
$guard$;

create table public.wba_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform = 'wordpress'),
  blog_ref text check (char_length(blog_ref) <= 300),
  blog_name text check (char_length(blog_name) <= 200),
  topic text check (char_length(topic) <= 500),
  title text not null default '' check (char_length(title) <= 300),
  html text not null default '' check (char_length(html) <= 300000),
  excerpt text check (char_length(excerpt) <= 320),
  slug text check (char_length(slug) <= 200),
  tags text[] not null default '{}',
  category_ids integer[] not null default '{}',
  images jsonb not null default '[]'::jsonb,
  mode text check (mode in ('draft', 'publish', 'schedule')),
  scheduled_at timestamptz,
  status text not null default 'writing'
    check (status in ('writing', 'ready', 'publishing', 'draft', 'published', 'scheduled', 'failed', 'uncertain')),
  remote_id text check (char_length(remote_id) <= 100),
  remote_url text check (char_length(remote_url) <= 1000),
  error_code text check (char_length(error_code) <= 40),
  error_detail text check (char_length(error_detail) <= 400),
  published_at timestamptz,
  keep_images boolean not null default false,
  expires_at timestamptz default (now() + interval '30 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  image_expires_at timestamptz,
  source_bundle jsonb,
  constraint wba_posts_source_bundle_object check (source_bundle is null or jsonb_typeof(source_bundle) = 'object')
);
create index wba_posts_owner on public.wba_posts (user_id, created_at desc);
create index wba_posts_sweep on public.wba_posts (expires_at) where expires_at is not null;
create index wba_posts_image_sweep on public.wba_posts (image_expires_at) where image_expires_at is not null;
alter table public.wba_posts enable row level security;
revoke all on public.wba_posts from public, anon, authenticated;
grant select (id, user_id, platform, title, topic, status, html, excerpt, slug, tags, images,
  updated_at, created_at, remote_id, remote_url, scheduled_at, published_at, error_detail, expires_at)
  on public.wba_posts to authenticated;
grant all on public.wba_posts to service_role;
create policy wba_posts_select_own on public.wba_posts for select to authenticated using ((select auth.uid()) = user_id);

-- 6. 글감 보관함(모은 날+30일)
create table public.wba_collected_materials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_slug text not null check (source_slug in ('wordpress-auto')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  updated_at timestamptz not null default clock_timestamp(),
  candidate jsonb not null,
  check (expires_at > created_at and expires_at <= created_at + interval '30 days'),
  check (jsonb_typeof(candidate) = 'object')
);
create index wba_collected_materials_owner_created on public.wba_collected_materials(user_id, created_at desc);
create index wba_collected_materials_expiry on public.wba_collected_materials(expires_at);
alter table public.wba_collected_materials enable row level security;
revoke all on public.wba_collected_materials from anon, authenticated;
grant select (id, user_id, source_slug, created_at, expires_at, updated_at, candidate) on public.wba_collected_materials to authenticated;
grant all on public.wba_collected_materials to service_role;
create policy wba_collected_materials_owner_read on public.wba_collected_materials for select to authenticated
using ((select auth.uid()) = user_id and expires_at > now());

create function public.wba_edit_collected_materials(p_owner uuid, p_changes jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare change jsonb; current_row public.wba_collected_materials;
begin
  if p_owner is null or p_changes is null or jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) > 500 then raise exception 'invalid_changes'; end if;
  if exists (select 1 from jsonb_array_elements(p_changes) e
              where jsonb_typeof(e.value) is distinct from 'object'
                 or e.value->>'id' is null or e.value->>'revision' is null
                 or (coalesce(e.value->>'delete', '') <> 'true' and jsonb_typeof(e.value->'fields') is distinct from 'object')) then
    raise exception 'invalid_changes';
  end if;
  if (select count(*) <> count(distinct value->>'id') from jsonb_array_elements(p_changes)) then raise exception 'duplicate_changes'; end if;
  for change in select value from jsonb_array_elements(p_changes) order by value->>'id' loop
    select * into current_row from public.wba_collected_materials
      where id = (change->>'id')::uuid and user_id = p_owner and expires_at > now() for update;
    if not found or current_row.updated_at is distinct from (change->>'revision')::timestamptz then raise exception 'source_conflict'; end if;
    if change->>'delete' = 'true' then
      delete from public.wba_collected_materials where id = current_row.id and user_id = p_owner;
    else
      update public.wba_collected_materials set candidate = candidate || (change->'fields'),
        updated_at = greatest(clock_timestamp(), current_row.updated_at + interval '1 microsecond')
        where id = current_row.id and user_id = p_owner;
    end if;
  end loop;
end $$;
revoke all on function public.wba_edit_collected_materials(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.wba_edit_collected_materials(uuid, jsonb) to service_role;

-- 7. 30일 정리 — 미발행 원고 30일·발행 원고 1년·만료 글감. 지울 이미지 경로를 돌려준다.
create function public.wba_cleanup()
returns table (image_path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.wba_collected_materials m where m.expires_at < now();
  return query
  with gone as (
    delete from public.wba_posts p
     where (not p.keep_images and p.expires_at is not null and p.expires_at < now()
             and not (p.status = 'scheduled' and p.scheduled_at is not null and p.scheduled_at > now()))
        or (p.keep_images and p.image_expires_at is not null and p.image_expires_at < now())
    returning p.images
  )
  select (img ->> 'path')::text
    from gone, jsonb_array_elements(gone.images) as img
   where img ? 'path';
end;
$$;
revoke all on function public.wba_cleanup() from public, anon, authenticated;
grant execute on function public.wba_cleanup() to service_role;

-- 8. 글감 분류(본인 관리)
create table public.wba_content_categories (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (char_length(id) <= 80),
  name text not null check (char_length(name) <= 60),
  slug text not null default '' check (char_length(slug) <= 80),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.wba_content_categories enable row level security;
revoke all on public.wba_content_categories from public, anon, authenticated;
grant select, insert, update, delete on public.wba_content_categories to authenticated;
grant all on public.wba_content_categories to service_role;
create policy wba_content_categories_owner_manage on public.wba_content_categories
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 생성된 원고 사진의 미리보기에 기존 키트의 공개 URL을 사용한다.
-- 새 사용자 쓰기 정책을 만들지 않는다. 파일 쓰기와 삭제는 키트 서버 경로에서만 수행한다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wba-images', 'wba-images', true, 10485760, array['image/jpeg','image/png','image/webp']);

commit;
