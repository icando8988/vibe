-- 자료실 v2 — 음악·영상 형식 + 자료실 합계 상한 900MiB. BE-LIBRARY-FIX-ON-854F8FD5-CC-BACKEND-01, 2026-12-07
-- 근거: 주인님 지시(파일 형식 분류 이미지/음악/영상/문서/파일, "무료 요금제 안에서 최대"), Claude-master msg_ff501528e116·msg_d53f8d5a240f·msg_8503a6abe93f·msg_45798edc6626
-- 상태: 로컬 PGlite 시험으로만 검증. 운영 적용은 Claude-master가 배포 때 PRECHECK → 이 파일 → operations/library-v2/APPLY.sql 순서로.
--
-- 바꾸는 것(함수 세 개를 같은 이름으로 다시 정의 + 형식 순번 계산 열 kind_rank 하나, 트리거·check는 그대로)
--   * library_kind_for_ext: 기존 17개 확장자 갈래는 그대로, 새 갈래 audio(mp3·m4a·wav)·video(mp4·mov·webm)
--   * library_mime_for_ext: 위 6개 MIME. 올릴 때 브라우저가 보낸 형식 이름은 쓰지 않고 서버가 이 값으로 정해 서명 업로드에 쓴다.
--   * library_quota_bytes: 700MiB → 900MiB(943,718,400). 무료 1GB 중 100MB는 키트 그림용으로 남긴다.
-- 표의 kind check는 "kind = library_kind_for_ext(ext)" 비교라 갈래 목록 제약을 따로 바꿀 필요가 없다. 기존 행의 갈래는 바뀌지 않는다.
-- 파일 하나 50MB(byte_size check·버킷 file_size_limit)는 무료 요금제 한도라 그대로.
-- 유료 전환 때 바꿀 곳: 이 함수 library_quota_bytes 한 곳 + src/server/library/core.ts 상수(보고서 목록).
-- 기존 SQL 비수정, forward migration only.

create or replace function public.library_kind_for_ext(p_ext text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_ext
    when 'jpg' then 'image' when 'jpeg' then 'image' when 'png' then 'image' when 'webp' then 'image' when 'heic' then 'image'
    when 'mp3' then 'audio' when 'm4a' then 'audio' when 'wav' then 'audio'
    when 'mp4' then 'video' when 'mov' then 'video' when 'webm' then 'video'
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
    when 'mp3' then 'audio/mpeg'
    when 'm4a' then 'audio/mp4'
    when 'wav' then 'audio/wav'
    when 'mp4' then 'video/mp4'
    when 'mov' then 'video/quicktime'
    when 'webm' then 'video/webm'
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
as $$ select 943718400::bigint $$; -- 900 MiB

-- 다시 정의해도 권한은 남지만, 처음 정의와 같게 한 번 더 둔다.
revoke all on function public.library_kind_for_ext(text) from public, anon;
revoke all on function public.library_mime_for_ext(text) from public, anon;
revoke all on function public.library_quota_bytes() from public, anon;
grant execute on function public.library_kind_for_ext(text) to authenticated, service_role;
grant execute on function public.library_mime_for_ext(text) to authenticated, service_role;
grant execute on function public.library_quota_bytes() to authenticated, service_role;

-- 형식 순 정렬(R2, Claude-master msg_8c7f49f3464b): 주인님 칸 순서 이미지/음악/영상/문서/파일(지도·압축).
-- 글자 순(kind)으로는 이 순서가 안 나와서, kind에서 계산되는 순번 열을 둔다(저장 계산 열, 앱이 쓸 수 없음).
-- 같은 형식 안 순서는 화면 쪽에서 ext → title 그대로. 기존 행은 열을 더할 때 자동으로 채워진다.
alter table public.library_items
  add column kind_rank smallint generated always as (
    case kind
      when 'image' then 1 when 'audio' then 2 when 'video' then 3
      when 'document' then 4 when 'map' then 5 when 'archive' then 6
      else 9
    end
  ) stored;
-- 정렬에 쓰려면 읽기 권한이 필요하다(표는 열 단위 grant 관례).
grant select (kind_rank) on table public.library_items to authenticated;
