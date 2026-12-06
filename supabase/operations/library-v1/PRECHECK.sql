-- 읽기 전용: 20261206120000_admin_library.sql 적용 전 확인. 아무것도 바꾸지 않는다. 결과는 한 줄이다.
-- 기대값(처음 적용): admin_guard·storage_buckets true, existing_table·existing_bucket·existing_policies 0.
-- used_mb: 지금 프로젝트 전체 파일 사용량(MB). 무료 1GB에서 이 값을 빼고 남는 만큼만 자료실 상한(700MiB)이 실제로 쓰인다.
--   used_mb가 300을 넘으면 적용 전에 상한(public.library_quota_bytes)을 낮출지 주인님께 여쭙는다.
select to_regprocedure('private.is_distribution_admin()') is not null as admin_guard,
       to_regclass('storage.buckets') is not null as storage_buckets,
       to_regclass('public.library_items') is not null as existing_table,
       (select count(*) from storage.buckets where id = 'library-files') as existing_bucket,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
         and policyname like 'library_files_%') as existing_policies,
       (select round(coalesce(sum((metadata->>'size')::bigint), 0) / 1048576.0, 1) from storage.objects) as used_mb,
       (select count(*) from pg_trigger where tgrelid = 'storage.buckets'::regclass and not tgisinternal) as storage_bucket_triggers;
