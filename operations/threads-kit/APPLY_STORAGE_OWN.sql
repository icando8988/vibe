-- 쓰레드 그림 보관함(post-images) 쓰기 정책을 본인 폴더로 좁힘. BE-THREADS-STORAGE-OWN, 2026-12-07
-- 근거: Claude-master msg_82e55185035f(보안 구멍: 관리자라면 다른 계정 폴더에도 올리기·덮어쓰기·지우기 가능).
-- 다른 키트(insta-post-images·blog-post-images)와 같은 모양: 승인 관리자(private.is_distribution_admin) + 첫 폴더 = 본인 계정 번호.
-- 바꾸지 않는 것: 버킷(공개 그대로)·누구나 읽기 정책·서버(service_role) 올리기·30일 정리(정책을 거치지 않음).
-- 화면 올리기는 이미 "<본인 계정 번호>/<무작위>.<확장자>" 경로(src/kits/threads/components/posts/PostForm.tsx)라 그대로 된다.
-- 순서: PRECHECK_STORAGE_OWN.sql → 이 파일 → PRECHECK 다시(own_folder_policies 3). 되돌리기: ROLLBACK_STORAGE_OWN.sql.
-- 주의: 옛 APPLY_STORAGE.sql을 다시 돌리면 예전(폴더 제한 없음)으로 돌아간다 — 그 파일은 다시 돌리지 말 것.
begin;

do $$ begin
  if to_regclass('storage.objects') is null then
    raise exception 'precheck: Supabase Storage schema is unavailable';
  end if;
  if not exists (select 1 from storage.buckets where id = 'post-images' and public is true) then
    raise exception 'precheck: post-images bucket missing or not public';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('threads_kit_images_select_public', 'threads_kit_images_insert_admin', 'threads_kit_images_update_admin', 'threads_kit_images_delete_admin')) <> 4 then
    raise exception 'precheck: Threads storage policies are not the expected four';
  end if;
end $$;

drop policy if exists threads_kit_images_insert_admin on storage.objects;
create policy threads_kit_images_insert_admin on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images' and (select private.is_distribution_admin())
    and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists threads_kit_images_update_admin on storage.objects;
create policy threads_kit_images_update_admin on storage.objects for update to authenticated
  using (bucket_id = 'post-images' and (select private.is_distribution_admin())
    and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'post-images' and (select private.is_distribution_admin())
    and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists threads_kit_images_delete_admin on storage.objects;
create policy threads_kit_images_delete_admin on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and (select private.is_distribution_admin())
    and (storage.foldername(name))[1] = (select auth.uid())::text);

do $$ begin
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('threads_kit_images_insert_admin', 'threads_kit_images_update_admin', 'threads_kit_images_delete_admin')
      and coalesce(with_check, qual) like '%foldername%') <> 3 then
    raise exception 'post-check: own-folder policies missing';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'threads_kit_images_select_public') then
    raise exception 'post-check: public read policy missing';
  end if;
end $$;

commit;

select 'threads_storage_own_folder_applied' as result;
