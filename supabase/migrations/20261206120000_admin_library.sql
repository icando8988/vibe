-- 자료실(관리자 전용) — BE-LIBRARY-DESIGN-ON-EBEEA96E-CC-BACKEND-01, 2026-12-06 초안
-- 상태: 로컬 PGlite 시험으로만 검증. 운영 DB·storage 미적용(주인님 승인 뒤 적용).
--
-- 설계 요점
--   * 표 하나(public.library_items). 관리자끼리 함께 쓰는 자료실이라 행 주인 구분 없이 승인 관리자 모두 읽는다.
--   * 화면(authenticated)은 읽기만. 쓰기(올리기 예약·완료·고치기·휴지통·영구 삭제)는 서버(service_role)가
--     private.is_distribution_admin()을 확인한 뒤에만 한다. 그래서 authenticated에는 select만 준다.
--   * 파일 자체는 비공개 버킷 library-files에 둔다. storage.objects 정책은 만들지 않는다(서버가 서명 주소로만 올리고 내려받음).
--     버킷 생성은 운영 작업(supabase/operations/library-v1/APPLY.sql) — 시험용 DB에는 storage 스키마가 없다.
--   * 불변 조건은 트리거·check로 service_role에도 걸린다(서버 버그로 깨지지 않게).
--     - 한 파일 1B~50MB(Supabase 무료 요금제 파일 상한 50MB), 자료실 합계 700MiB(무료 1GB 중 300MB는 키트 그림용으로 남김)
--     - 확장자 → 파일 갈래·MIME 고정, 저장 경로 = id.확장자(바꿀 수 없음)
--     - 상태 pending → ready 한 방향, 휴지통(deleted_at)은 ready에서만, 영구 삭제는 pending이거나 휴지통에 있을 때만
--     - truncate 막음
-- 기존 SQL 비수정, forward migration only.

-- ----------------------------------------------------------------------------
-- 1. 도움 함수(검사용, 순수 함수)
-- ----------------------------------------------------------------------------
create or replace function public.library_kind_for_ext(p_ext text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_ext
    when 'jpg' then 'image' when 'jpeg' then 'image' when 'png' then 'image' when 'webp' then 'image' when 'heic' then 'image'
    when 'pdf' then 'document' when 'docx' then 'document' when 'xlsx' then 'document' when 'pptx' then 'document'
    when 'hwp' then 'document' when 'txt' then 'document' when 'md' then 'document'
    when 'gpx' then 'map' when 'kml' then 'map' when 'kmz' then 'map' when 'geojson' then 'map'
    when 'zip' then 'archive'
    else null
  end;
$$;

-- 브라우저가 보내는 MIME은 믿지 않는다(gpx·hwp·kmz는 흔히 application/octet-stream). 서버가 확장자로 정해 서명 업로드에 쓴다.
create or replace function public.library_mime_for_ext(p_ext text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_ext
    when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg' when 'png' then 'image/png' when 'webp' then 'image/webp'
    when 'heic' then 'image/heic'
    when 'pdf' then 'application/pdf'
    when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    when 'pptx' then 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    when 'hwp' then 'application/x-hwp'
    when 'txt' then 'text/plain'
    when 'md' then 'text/markdown'
    when 'gpx' then 'application/gpx+xml'
    when 'kml' then 'application/vnd.google-earth.kml+xml'
    when 'kmz' then 'application/vnd.google-earth.kmz'
    when 'geojson' then 'application/geo+json'
    when 'zip' then 'application/zip'
    else null
  end;
$$;

-- 태그: 0~10개, 각 1~30자, 앞뒤 공백·제어 문자 없음, 대소문자 무시 중복 없음, 1차원
create or replace function public.library_tags_valid(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null
    and pg_catalog.cardinality(p) <= 10
    and (pg_catalog.cardinality(p) = 0 or pg_catalog.array_ndims(p) = 1)
    and pg_catalog.array_position(p, null) is null
    and coalesce((select pg_catalog.bool_and(
          pg_catalog.char_length(t) between 1 and 30
          and t = pg_catalog.btrim(t)
          and t !~ '[[:cntrl:]]'
        ) from pg_catalog.unnest(p) t), true)
    and (select pg_catalog.count(distinct pg_catalog.lower(t)) = pg_catalog.count(*) from pg_catalog.unnest(p) t);
$$;

-- 자료실 합계 상한(바이트). 바꿀 때는 이 함수만 forward migration으로 다시 만든다.
create or replace function public.library_quota_bytes()
returns bigint
language sql
immutable
set search_path = ''
as $$ select 734003200::bigint $$; -- 700 MiB

revoke all on function public.library_kind_for_ext(text) from public, anon;
revoke all on function public.library_mime_for_ext(text) from public, anon;
revoke all on function public.library_tags_valid(text[]) from public, anon;
revoke all on function public.library_quota_bytes() from public, anon;
grant execute on function public.library_kind_for_ext(text) to authenticated, service_role;
grant execute on function public.library_mime_for_ext(text) to authenticated, service_role;
grant execute on function public.library_tags_valid(text[]) to authenticated, service_role;
grant execute on function public.library_quota_bytes() to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. 표
-- ----------------------------------------------------------------------------
create table public.library_items (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending' check (status in ('pending', 'ready')),
  section text not null check (section in ('general', 'reference')),
  ref_kind text check (ref_kind is null or ref_kind in ('map', 'trip_photo', 'document', 'other')),
  title text not null check (pg_catalog.char_length(title) between 1 and 120 and title = pg_catalog.btrim(title) and title !~ '[[:cntrl:]]'),
  description text not null default '' check (
    pg_catalog.char_length(description) <= 2000 and description !~ '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]'
  ),
  tags text[] not null default '{}' check (public.library_tags_valid(tags)),
  original_name text not null check (
    pg_catalog.char_length(original_name) between 1 and 255 and original_name !~ '[[:cntrl:]/\\]'
  ),
  ext text not null check (ext ~ '^[a-z0-9]{1,8}$' and public.library_kind_for_ext(ext) is not null),
  kind text not null,
  mime_type text not null,
  byte_size bigint not null check (byte_size between 1 and 52428800),
  width integer,
  height integer,
  storage_path text not null unique,
  -- 브라우저가 만든 작은 미리보기(thumbs/{id}.webp)가 있는지. 무료 요금제는 이미지 변환이 없어 원본을 카드에 띄우지 않으려고 둔다.
  has_thumb boolean not null default false,
  uploaded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ready_at timestamptz,
  deleted_at timestamptz,
  constraint library_items_section_shape check ((section = 'general') = (ref_kind is null)),
  constraint library_items_kind_matches check (kind = public.library_kind_for_ext(ext)),
  constraint library_items_mime_matches check (mime_type = public.library_mime_for_ext(ext)),
  constraint library_items_path_matches check (storage_path = id::text || '.' || ext),
  constraint library_items_dims check (
    (width is null and height is null)
    or (kind = 'image' and width between 1 and 100000 and height between 1 and 100000)
  ),
  constraint library_items_thumb_image check (not has_thumb or kind = 'image'),
  constraint library_items_ready_shape check ((status = 'ready') = (ready_at is not null)),
  constraint library_items_trash_shape check (deleted_at is null or status = 'ready')
);

comment on table public.library_items is '자료실(관리자 전용). 파일은 비공개 버킷 library-files의 storage_path. 쓰기는 서버(service_role)만.';

create index library_items_live_idx on public.library_items (created_at desc) where deleted_at is null and status = 'ready';
create index library_items_trash_idx on public.library_items (deleted_at) where deleted_at is not null;
create index library_items_pending_idx on public.library_items (created_at) where status = 'pending';
create index library_items_tags_idx on public.library_items using gin (tags);

-- ----------------------------------------------------------------------------
-- 3. 불변 조건 트리거
-- ----------------------------------------------------------------------------
create or replace function public.library_items_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_total bigint;
begin
  if tg_op = 'INSERT' then
    if new.uploaded_by is null then
      raise exception 'LIBRARY_UPLOADER_REQUIRED' using errcode = '23514';
    end if;
    if new.status <> 'pending' or new.ready_at is not null or new.deleted_at is not null then
      raise exception 'LIBRARY_INSERT_MUST_BE_PENDING' using errcode = '23514';
    end if;
    new.created_at := now();
    new.updated_at := now();
  elsif tg_op = 'UPDATE' then
    if new.id <> old.id or new.ext <> old.ext or new.kind <> old.kind or new.mime_type <> old.mime_type
       or new.storage_path <> old.storage_path or new.original_name <> old.original_name
       or new.created_at <> old.created_at then
      raise exception 'LIBRARY_IMMUTABLE_COLUMN' using errcode = '23514';
    end if;
    -- 올린 사람은 그대로, 또는 계정 삭제(on delete set null)로 비워지는 것만
    if new.uploaded_by is distinct from old.uploaded_by and new.uploaded_by is not null then
      raise exception 'LIBRARY_UPLOADER_IMMUTABLE' using errcode = '23514';
    end if;
    if old.status = 'ready' and new.status <> 'ready' then
      raise exception 'LIBRARY_STATUS_BACKWARD' using errcode = '23514';
    end if;
    -- 크기·가로세로는 올리기 완료 전(pending)에만 실제 값으로 고친다
    if old.status = 'ready' and (new.byte_size <> old.byte_size or new.has_thumb <> old.has_thumb
        or new.width is distinct from old.width or new.height is distinct from old.height) then
      raise exception 'LIBRARY_FILE_FACTS_FROZEN' using errcode = '23514';
    end if;
    if old.status = 'pending' and new.status = 'ready' then
      new.ready_at := now();
    elsif new.ready_at is distinct from old.ready_at then
      raise exception 'LIBRARY_READY_AT_IMMUTABLE' using errcode = '23514';
    end if;
    if new.deleted_at is not null and old.deleted_at is null then
      new.deleted_at := now();
    elsif new.deleted_at is not null and new.deleted_at <> old.deleted_at then
      raise exception 'LIBRARY_DELETED_AT_IMMUTABLE' using errcode = '23514';
    end if;
    new.updated_at := now();
  end if;

  -- 합계 상한: 휴지통·올리는 중 포함 전부. 동시 올리기는 같은 잠금으로 줄 세운다.
  if tg_op = 'INSERT' or new.byte_size <> old.byte_size then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('public.library_items.quota'));
    select coalesce(sum(li.byte_size), 0) into v_total
      from public.library_items li
      where tg_op = 'INSERT' or li.id <> new.id;
    if v_total + new.byte_size > public.library_quota_bytes() then
      raise exception 'LIBRARY_QUOTA_EXCEEDED' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger library_items_guard before insert or update on public.library_items
  for each row execute function public.library_items_guard();

-- 영구 삭제는 올리는 중(pending, 실패·포기분 정리)이거나 휴지통에 있는 것만
create or replace function public.library_items_delete_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'pending' or old.deleted_at is not null then
    return old;
  end if;
  raise exception 'LIBRARY_DELETE_NEEDS_TRASH' using errcode = '23514';
end;
$$;

create trigger library_items_delete_guard before delete on public.library_items
  for each row execute function public.library_items_delete_guard();

create or replace function public.library_items_no_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'LIBRARY_TRUNCATE_FORBIDDEN' using errcode = '42501';
end;
$$;

create trigger library_items_no_truncate before truncate on public.library_items
  for each statement execute function public.library_items_no_truncate();

revoke all on function public.library_items_guard() from public, anon, authenticated;
revoke all on function public.library_items_delete_guard() from public, anon, authenticated;
revoke all on function public.library_items_no_truncate() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. 권한·RLS
-- ----------------------------------------------------------------------------
alter table public.library_items enable row level security;
revoke all on table public.library_items from public, anon, authenticated, service_role;
-- 화면은 열 단위 읽기만(저장소 관례: 표 전체 grant 금지). storage_path도 읽지만 비공개 버킷이라 서명 주소 없이는 못 연다.
grant select (id, status, section, ref_kind, title, description, tags, original_name, ext, kind, mime_type, byte_size,
  width, height, storage_path, has_thumb, uploaded_by, created_at, updated_at, ready_at, deleted_at) on table public.library_items to authenticated;
grant select, insert, update, delete on table public.library_items to service_role;

create policy library_items_admin_read on public.library_items for select to authenticated
  using ((select private.is_distribution_admin()));

-- ----------------------------------------------------------------------------
-- 5. 탭별 개수·사용량. 목록 화면 머리의 탭 숫자와 '사용 중 X MB / 700 MB' 막대에 쓴다.
--    used_bytes는 올리는 중·휴지통 포함 전부(상한 트리거와 같은 기준).
-- ----------------------------------------------------------------------------
create or replace function public.library_stats()
returns table (all_count bigint, general_count bigint, reference_count bigint, trash_count bigint, pending_count bigint,
  used_bytes bigint, quota_bytes bigint)
language sql
stable
set search_path = ''
as $$
  select
    count(*) filter (where status = 'ready' and deleted_at is null),
    count(*) filter (where status = 'ready' and deleted_at is null and section = 'general'),
    count(*) filter (where status = 'ready' and deleted_at is null and section = 'reference'),
    count(*) filter (where deleted_at is not null),
    count(*) filter (where status = 'pending'),
    coalesce(sum(byte_size), 0)::bigint,
    public.library_quota_bytes()
  from public.library_items;
$$;

revoke all on function public.library_stats() from public, anon;
-- 호출자 권한(security invoker)이라 RLS가 그대로 걸린다: 승인 관리자가 아니면 모두 0.
grant execute on function public.library_stats() to authenticated, service_role;
