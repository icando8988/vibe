-- Safe rollback: revoke worker entry points and remove the connection guard.
-- Preserve post rows and claim fields for investigation; no content is dropped.
begin;

revoke all on function public.kit_threads_claim_due_posts(text,uuid,integer) from public, anon, authenticated, service_role;
revoke all on function public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text,boolean) from public, anon, authenticated, service_role;
drop trigger if exists threads_posts_connection_guard on public.threads_posts;

do $$ begin
  if exists (select 1 from pg_trigger where tgname='threads_posts_connection_guard' and not tgisinternal) then
    raise exception 'Threads connection guard rollback post-check failed';
  end if;
end $$;

commit;
