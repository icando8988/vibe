begin;

drop policy if exists threads_kit_images_delete_admin on storage.objects;
drop policy if exists threads_kit_images_update_admin on storage.objects;
drop policy if exists threads_kit_images_insert_admin on storage.objects;
drop policy if exists threads_kit_images_select_public on storage.objects;
do $$ begin
  if exists (select 1 from pg_policies where schemaname='storage' and tablename='objects'
      and policyname in ('threads_kit_images_select_public','threads_kit_images_insert_admin','threads_kit_images_update_admin','threads_kit_images_delete_admin')) then
    raise exception 'Threads Storage policy rollback post-check failed';
  end if;
end $$;
commit;
-- The bucket may be shared by other programs; remove it manually only after
-- confirming it has no objects or external references.
