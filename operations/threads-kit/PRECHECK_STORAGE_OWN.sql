-- 쓰레드 그림 보관함(post-images) 쓰기 정책 본인 폴더 제한 — 적용 전 읽기 전용 확인(한 줄). BE-THREADS-STORAGE-OWN, 2026-12-07
-- 아무것도 바꾸지 않는다. Supabase SQL 편집기에서 그대로 실행.
-- 기대값(적용 전): bucket_public true, policy_count 4, own_folder_policies 0, policies에 지금 운영 정책 이름·조건 4개.
-- 적용 뒤 다시 돌리면 own_folder_policies 3.
-- objects_outside_own_folder: 첫 폴더 이름이 가입 계정 번호가 아닌 파일 수(정보용, 적용해도 지워지지 않음 — 서버 정리 작업은 service_role이라 계속 지울 수 있음).
select
  (select public from storage.buckets where id = 'post-images') as bucket_public,
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname like 'threads\_kit\_images\_%') as policy_count,
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname like 'threads\_kit\_images\_%'
     and coalesce(with_check, qual) like '%foldername%') as own_folder_policies,
  (select jsonb_agg(jsonb_build_object('name', policyname, 'cmd', cmd, 'roles', roles, 'using', qual, 'check', with_check) order by policyname)
     from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and (policyname like 'threads\_kit\_images\_%' or coalesce(qual, '') like '%post-images%' or coalesce(with_check, '') like '%post-images%')) as policies,
  (select count(*) from storage.objects where bucket_id = 'post-images') as objects_total,
  (select count(*) from storage.objects o where o.bucket_id = 'post-images'
     and not exists (select 1 from auth.users u where u.id::text = (storage.foldername(o.name))[1])) as objects_outside_own_folder;
