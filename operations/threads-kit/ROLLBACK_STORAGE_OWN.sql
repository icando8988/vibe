-- APPLY_STORAGE_OWN.sql 되돌리기: 쓰기 정책 세 개를 옛 APPLY_STORAGE.sql 그대로(관리자면 어느 폴더든)로 돌린다.
-- 보안이 다시 느슨해지므로, 화면 올리기가 막히는 등 꼭 필요할 때만. 버킷·읽기 정책·파일은 건드리지 않는다.
begin;

drop policy if exists threads_kit_images_insert_admin on storage.objects;
create policy threads_kit_images_insert_admin on storage.objects for insert to authenticated
  with check(bucket_id='post-images' and (select private.is_admin()));
drop policy if exists threads_kit_images_update_admin on storage.objects;
create policy threads_kit_images_update_admin on storage.objects for update to authenticated
  using(bucket_id='post-images' and (select private.is_admin())) with check(bucket_id='post-images' and (select private.is_admin()));
drop policy if exists threads_kit_images_delete_admin on storage.objects;
create policy threads_kit_images_delete_admin on storage.objects for delete to authenticated
  using(bucket_id='post-images' and (select private.is_admin()));

do $$ begin
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname like 'threads\_kit\_images\_%' and coalesce(with_check, qual) like '%foldername%') <> 0 then
    raise exception 'rollback post-check failed';
  end if;
end $$;

commit;

select 'threads_storage_own_folder_rolled_back' as result;
