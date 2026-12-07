-- 자료실 v2 운영 적용(주인님 배포 지시 뒤에만). 순서: PRECHECK(ok_to_apply true 확인) → migration 20261207130000_library_media_quota.sql → 아래.
-- 버킷은 그대로 비공개, file_size_limit 50MB(무료 요금제 파일 상한) 그대로. 허용 형식에 음악·영상 6개만 더한다.
-- allowed_mime_types는 public.library_mime_for_ext와 같은 목록(시험 tests/library/library-mime-list.test.ts로 맞춤).
update storage.buckets
   set allowed_mime_types = array[
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'audio/mpeg', 'audio/mp4', 'audio/wav',
    'video/mp4', 'video/quicktime', 'video/webm',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/x-hwp', 'text/plain', 'text/markdown',
    'application/gpx+xml', 'application/vnd.google-earth.kml+xml', 'application/vnd.google-earth.kmz', 'application/geo+json',
    'application/zip'
  ]
 where id = 'library-files';

-- 확인(한 줄): bucket_private true, file_limit 52428800, mime_count 22, quota_mib 900, mp4_kind video, kind_rank_col 1
select (select not public from storage.buckets where id = 'library-files') as bucket_private,
       (select file_size_limit from storage.buckets where id = 'library-files') as file_limit,
       (select cardinality(allowed_mime_types) from storage.buckets where id = 'library-files') as mime_count,
       public.library_quota_bytes() / 1048576 as quota_mib,
       public.library_kind_for_ext('mp4') as mp4_kind,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'library_items' and column_name = 'kind_rank') as kind_rank_col;
