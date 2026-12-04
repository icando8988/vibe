-- 되돌리기(자료 삭제). 주인님이 인스타 자동화 자료·이미지가 더는 필요 없다고 확인한 뒤에만 실행한다. 자동 실행 없음.
-- 버킷 안 파일은 먼저 Storage API로 지워야 한다(파일이 남아 있으면 버킷 행은 지우지 않는다).
-- 주의: PRECHECK의 storage_bucket_triggers가 0이 아니면 storage.buckets 직접 삭제가 트리거에 막혀 이 스크립트 전체가 취소될 수 있다
--   (안전하지만 되돌리기는 안 됨). 그때는 아래 "delete from storage.buckets" 두 문장만 빼고 실행하고, 빈 버킷은 Supabase 대시보드(Storage)에서 지운다.
begin;

drop policy if exists insta_post_images_admin_delete on storage.objects;
drop policy if exists insta_post_images_admin_update on storage.objects;
drop policy if exists insta_post_images_admin_insert on storage.objects;
drop policy if exists insta_post_images_public_read on storage.objects;

delete from storage.buckets where id = 'insta-post-images'
  and not exists (select 1 from storage.objects where bucket_id = 'insta-post-images');
delete from storage.buckets where id = 'cardnews-images'
  and not exists (select 1 from storage.objects where bucket_id = 'cardnews-images');

drop table if exists public.insta_post_slides;
drop table if exists public.insta_posts;
drop table if exists public.cns_insta_posts;
drop table if exists public.cns_projects;
drop table if exists public.cns_templates;
drop table if exists public.insta_candidates;
drop table if exists public.insta_member_scheduler;
drop table if exists public.cns_member_scheduler;
drop table if exists public.insta_newsblur_accounts;
drop table if exists public.insta_member_platform_accounts;
drop table if exists public.insta_accounts;
drop table if exists public.insta_integration_catalog;
drop table if exists public.insta_work_inbox;
drop table if exists public.insta_member_watch_accounts;

commit;
