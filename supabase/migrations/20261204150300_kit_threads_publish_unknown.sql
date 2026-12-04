begin;

alter table public.threads_posts drop constraint if exists threads_posts_status_check;
alter table public.threads_posts add constraint threads_posts_status_check
  check (status in ('draft','scheduled','publishing','publish_unknown','published','failed'));

revoke all on function public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text) from public, anon, authenticated, service_role;
drop function if exists public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text);

create function public.kit_threads_complete_post(
  p_owner_id uuid, p_post_id uuid, p_worker_id text, p_success boolean,
  p_external_post_id text default null, p_permalink text default null, p_error_message text default null,
  p_outcome_unknown boolean default false
) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  perform public.distribution_assert_admin_actor(p_owner_id);
  perform public.distribution_assert_worker_ref(p_worker_id);
  if p_success and (p_external_post_id is null or char_length(p_external_post_id) not between 1 and 128) then
    raise exception 'invalid external post id' using errcode='invalid_parameter_value';
  end if;
  update public.threads_posts set
    status=case when p_success then 'published' when p_outcome_unknown then 'publish_unknown' else 'failed' end,
    threads_post_id=case when p_success then p_external_post_id else null end,
    threads_permalink=case when p_success then left(p_permalink,2048) else null end,
    error_message=case when p_success then null else left(coalesce(p_error_message,'Threads publish failed'),500) end,
    dispatch_worker_id=null, dispatch_started_at=null
  where id=p_post_id and user_id=p_owner_id and status='publishing' and dispatch_worker_id=p_worker_id;
  get diagnostics v_count = row_count;
  return v_count=1;
end;
$$;

revoke all on function public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text,boolean) to service_role;

commit;
