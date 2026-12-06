-- 자료실 v1 운영 적용(주인님 승인 뒤에만). 순서: PRECHECK 확인 → migration 20261206120000_admin_library.sql 전체 → 아래 버킷.
-- 버킷은 비공개(public=false). storage.objects 정책은 만들지 않는다: 올리기는 서버가 만든 서명 업로드 주소로,
-- 내려받기·미리보기는 서버가 만든 서명 주소(유효 10분)로만 한다. 그래서 로그인 회원·비로그인 모두 직접 접근 0.
-- file_size_limit 50MB = Supabase 무료 요금제 파일 상한. allowed_mime_types는 public.library_mime_for_ext와 같은 목록.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('library-files', 'library-files', false, 52428800, array[
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/x-hwp', 'text/plain', 'text/markdown',
    'application/gpx+xml', 'application/vnd.google-earth.kml+xml', 'application/vnd.google-earth.kmz', 'application/geo+json',
    'application/zip'
  ])
on conflict (id) do nothing;

-- 확인(한 줄): bucket_private true, policies 0, table_rls true
select (select not public from storage.buckets where id = 'library-files') as bucket_private,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'library_files_%') as policies,
       (select relrowsecurity from pg_class where oid = 'public.library_items'::regclass) as table_rls;
