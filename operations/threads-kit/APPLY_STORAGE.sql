-- Run only in the intended Supabase project. This is intentionally outside
-- migrations because PGlite does not provide storage.buckets/storage.objects.
begin;

do $$ begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Supabase Storage schema is unavailable; do not apply this script here';
  end if;
  insert into storage.buckets(id,name,public) values('post-images','post-images',true) on conflict(id) do nothing;
end $$;

drop policy if exists threads_kit_images_select_public on storage.objects;
create policy threads_kit_images_select_public on storage.objects for select to public using(bucket_id='post-images');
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
  if not exists (select 1 from storage.buckets where id='post-images' and public is true) then
    raise exception 'post-images bucket post-check failed';
  end if;
  if (select count(*) from pg_policies where schemaname='storage' and tablename='objects'
      and policyname in ('threads_kit_images_select_public','threads_kit_images_insert_admin','threads_kit_images_update_admin','threads_kit_images_delete_admin')) <> 4 then
    raise exception 'Threads Storage policy post-check failed';
  end if;
end $$;

commit;
