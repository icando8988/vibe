select current_database() as database_name,
       to_regclass('public.threads_posts') as threads_posts,
       to_regclass('public.threads_categories') as threads_categories,
       to_regclass('public.threads_candidates') as threads_candidates,
       to_regclass('public.threads_newsblur_accounts') as threads_newsblur_accounts,
       to_regclass('public.threads_member_scheduler') as threads_member_scheduler,
       to_regclass('public.distribution_channel_connections') as shared_threads_connections,
       to_regprocedure('public.kit_threads_claim_due_posts(text,uuid,integer)') as claim_rpc,
       to_regprocedure('public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text,boolean)') as complete_rpc,
       to_regclass('storage.buckets') as storage_buckets,
       to_regclass('storage.objects') as storage_objects,
       (select string_agg(t.tgname, ', ' order by t.tgname)
          from pg_trigger t
          join pg_class c on c.oid=t.tgrelid
          join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='storage' and c.relname in ('buckets','objects') and not t.tgisinternal
       ) as storage_bucket_triggers;

select table_name, row_security
from information_schema.tables t
join pg_class c on c.relname=t.table_name
where t.table_schema='public' and t.table_name like 'threads_%'
order by table_name;
