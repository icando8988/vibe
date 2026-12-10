-- 발행 허브 사진 보관함 PRECHECK(읽기만, 한 줄). 아무것도 바꾸지 않는다.
-- 기대값(처음 적용): storage_buckets true, existing_bucket 0, existing_policies 0.
-- 적용 뒤: existing_bucket 1, bucket_ok true(비공개·10MB·사진 4형식), existing_policies 0.
-- used_mb: 지금 프로젝트 전체 파일 사용량(MB, 무료 1GB). 자료실 상한 200MB와 합쳐 700을 넘으면 적용 전에 주인님께 여쭙는다.
-- storage_delete_guards: 버킷 직접 삭제를 막는 트리거 수(Supabase protect_delete). 0이 아니면 ROLLBACK의 버킷 삭제 줄이 막히니 대시보드에서 지운다.
-- (이름 길이 검사 같은 다른 기본 트리거는 세지 않는다.)
select to_regclass('storage.buckets') is not null as storage_buckets,
       (select count(*) from storage.buckets where id = 'publish-hub') as existing_bucket,
       coalesce((select not b.public and b.file_size_limit = 10485760
                        and b.allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']::text[]
                 from storage.buckets b where b.id = 'publish-hub'), false) as bucket_ok,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'publish_hub_%') as existing_policies,
       (select count(*) from storage.objects where bucket_id = 'publish-hub') as hub_objects,
       (select round(coalesce(sum((metadata->>'size')::bigint), 0) / 1048576.0, 1) from storage.objects) as used_mb,
       (select count(*) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
         where t.tgrelid = 'storage.buckets'::regclass and not t.tgisinternal
           and (p.proname = 'protect_delete' or t.tgname like 'protect%delete%')) as storage_delete_guards;
