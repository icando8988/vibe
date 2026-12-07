-- 자료실 v2 되돌리기. 음악·영상 행이 하나라도 있거나 합계가 700MiB를 넘으면 멈춘다(그 파일을 먼저 지우고 휴지통도 비운 뒤 다시).
do $$
declare
  v_media bigint;
  v_used bigint;
begin
  select count(*) into v_media from public.library_items where ext in ('mp3', 'm4a', 'wav', 'mp4', 'mov', 'webm');
  if v_media > 0 then
    raise exception 'LIBRARY_V2_ROLLBACK_BLOCKED: 음악·영상 자료 %개가 남아 있습니다. 먼저 영구 삭제하세요.', v_media;
  end if;
  select coalesce(sum(byte_size), 0) into v_used from public.library_items;
  if v_used > 734003200 then
    raise exception 'LIBRARY_V2_ROLLBACK_BLOCKED: 자료실 합계 %바이트가 700MiB를 넘습니다. 먼저 줄이세요.', v_used;
  end if;
end $$;

-- R2: 형식 순번 열을 먼저 지운다(열 단위 권한도 같이 사라짐).
alter table public.library_items drop column if exists kind_rank;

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

create or replace function public.library_quota_bytes()
returns bigint
language sql
immutable
set search_path = ''
as $$ select 734003200::bigint $$; -- 700 MiB

update storage.buckets
   set allowed_mime_types = array[
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/x-hwp', 'text/plain', 'text/markdown',
    'application/gpx+xml', 'application/vnd.google-earth.kml+xml', 'application/vnd.google-earth.kmz', 'application/geo+json',
    'application/zip'
  ]
 where id = 'library-files';
