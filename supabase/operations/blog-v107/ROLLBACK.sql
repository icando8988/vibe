-- Destructive rollback. Run only after the site owner confirms Blog data and
-- storage objects are no longer needed. This does not execute automatically.
begin;

drop policy if exists blog_post_images_admin_delete on storage.objects;
drop policy if exists blog_post_images_admin_update on storage.objects;
drop policy if exists blog_post_images_admin_insert on storage.objects;
drop policy if exists blog_post_images_public_read on storage.objects;

-- Storage objects must be removed through the Storage API before this bucket is dropped.
delete from storage.buckets where id = 'blog-post-images'
  and not exists (select 1 from storage.objects where bucket_id = 'blog-post-images');

drop table if exists public.blog_post_categories;
drop table if exists public.blog_posts;
drop table if exists public.blog_candidates;
drop table if exists public.blog_categories;
drop table if exists public.blog_authors;
drop table if exists public.blog_newsblur_accounts;
drop table if exists public.blog_personal_access_tokens;
drop table if exists public.blog_work_inbox;
drop function if exists public.blog_set_updated_at();

commit;
