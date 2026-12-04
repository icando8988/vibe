-- 읽기 전용: 20261204150000_kit_instagram_tables.sql 적용 전 확인. 아무것도 바꾸지 않는다. 결과는 한 줄이다.
-- 기대값(처음 적용): admin_guard·updated_at_trigger·storage_buckets 모두 true, existing_tables·existing_buckets·existing_policies 모두 0.
-- storage_bucket_triggers: 0이 아니면 Supabase가 버킷 직접 삭제를 막을 수 있다. 그때 ROLLBACK은 머리말 대처대로 버킷 삭제 두 줄을 빼고 돌린다.
select to_regprocedure('private.is_distribution_admin()') is not null as admin_guard,
       to_regprocedure('public.set_updated_at()') is not null as updated_at_trigger,
       to_regclass('storage.buckets') is not null as storage_buckets,
       (select count(*) from unnest(array['insta_accounts', 'insta_posts', 'insta_post_slides', 'insta_candidates', 'insta_member_scheduler', 'cns_member_scheduler', 'insta_newsblur_accounts', 'insta_member_platform_accounts', 'insta_integration_catalog', 'insta_work_inbox', 'insta_member_watch_accounts', 'cns_projects', 'cns_templates', 'cns_insta_posts']) as t(name)
         where to_regclass('public.' || name) is not null) as existing_tables,
       (select count(*) from storage.buckets where id in ('cardnews-images', 'insta-post-images')) as existing_buckets,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
         and policyname like 'insta_post_images_%') as existing_policies,
       (select count(*) from pg_trigger where tgrelid = 'storage.buckets'::regclass and not tgisinternal) as storage_bucket_triggers;
