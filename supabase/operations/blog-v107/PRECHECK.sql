-- Read-only prerequisites and collision check for 20261204122001_kit_blog_schema.sql.
select to_regprocedure('private.is_distribution_admin()') as admin_guard,
       to_regclass('storage.buckets') as storage_buckets,
       to_regclass('storage.objects') as storage_objects;

select name
from (values
  ('blog_authors'), ('blog_categories'), ('blog_posts'), ('blog_post_categories'),
  ('blog_candidates'), ('blog_newsblur_accounts'), ('blog_personal_access_tokens'), ('blog_work_inbox')
) as expected(name)
where to_regclass('public.' || name) is not null;

select id, name, public
from storage.buckets
where id = 'blog-post-images';

select policyname
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname like 'blog_post_images_%';
