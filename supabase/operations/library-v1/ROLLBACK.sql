-- 자료실 v1 되돌리기. 올린 파일이 있으면 먼저 대시보드에서 library-files 안 파일을 비운다(버킷이 비어야 지워짐).
-- storage_bucket_triggers가 0이 아니면 버킷 직접 삭제가 막힐 수 있다: 그때는 버킷 삭제 줄을 빼고 대시보드에서 지운다.
delete from storage.buckets where id = 'library-files';
drop table if exists public.library_items;
drop function if exists public.library_items_guard();
drop function if exists public.library_items_delete_guard();
drop function if exists public.library_items_no_truncate();
drop function if exists public.library_stats();
drop function if exists public.library_quota_bytes();
drop function if exists public.library_tags_valid(text[]);
drop function if exists public.library_mime_for_ext(text);
drop function if exists public.library_kind_for_ext(text);
