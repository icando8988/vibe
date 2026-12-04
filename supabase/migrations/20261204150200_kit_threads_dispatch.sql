-- Secure cron dispatch for Threads Kit. Tokens never leave the existing
-- distribution credential RPC; claims contain post data and connection ids only.
alter table public.threads_posts add column if not exists connection_id uuid;
alter table public.threads_posts add column if not exists dispatch_worker_id text;
alter table public.threads_posts add column if not exists dispatch_started_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='threads_posts_connection_fk') then
    alter table public.threads_posts add constraint threads_posts_connection_fk
      foreign key(connection_id) references public.distribution_channel_connections(id) on delete restrict;
  end if;
end $$;

create or replace function public.kit_threads_assert_post_connection()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.distribution_assert_admin_actor(new.user_id);
  if new.status = 'scheduled' then
    if new.connection_id is null or not exists (
      select 1 from public.distribution_channel_connections c
      where c.id=new.connection_id and c.owner_id=new.user_id and c.channel='threads' and c.status='connected'
        and c.expires_at > now() and c.scopes @> array['threads_basic','threads_content_publish']::text[]
    ) then
      raise exception 'scheduled Threads post requires an active owned connection' using errcode='check_violation';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists threads_posts_connection_guard on public.threads_posts;
create trigger threads_posts_connection_guard before insert or update of user_id, connection_id, status
  on public.threads_posts for each row execute function public.kit_threads_assert_post_connection();

create or replace function public.kit_threads_claim_due_posts(p_worker_id text, p_owner_id uuid default null, p_limit integer default 10)
returns table(post_id uuid, owner_id uuid, connection_id uuid, content text, image_url text, video_filename text)
language plpgsql security definer set search_path = '' as $$
declare v_post public.threads_posts%rowtype;
begin
  perform public.distribution_assert_worker_ref(p_worker_id);
  if p_limit is null or p_limit < 1 or p_limit > 50 then raise exception 'invalid batch size' using errcode='invalid_parameter_value'; end if;
  if p_owner_id is not null then perform public.distribution_assert_admin_actor(p_owner_id); end if;
  for v_post in
    select p.* from public.threads_posts p
    where p.status='scheduled' and p.scheduled_at <= now() and p.connection_id is not null
      and (p_owner_id is null or p.user_id=p_owner_id)
    order by p.scheduled_at, p.id
    limit p_limit for update skip locked
  loop
    if not exists (
      select 1 from public.profiles p join public.role_assignments r on r.user_id=p.id
      where p.id=v_post.user_id and p.approval_status='approved' and r.role='admin'
    ) then
      update public.threads_posts set status='failed', error_message='Threads owner is no longer an approved administrator', dispatch_worker_id=null, dispatch_started_at=null where id=v_post.id;
      continue;
    end if;
    if not exists (
      select 1 from public.distribution_channel_connections c
      where c.id=v_post.connection_id and c.owner_id=v_post.user_id and c.channel='threads' and c.status='connected'
        and c.expires_at > now() and c.scopes @> array['threads_basic','threads_content_publish']::text[]
    ) then
      update public.threads_posts set status='failed', error_message='Threads connection is unavailable; reconnect before scheduling', dispatch_worker_id=null, dispatch_started_at=null where id=v_post.id;
      continue;
    end if;
    update public.threads_posts set status='publishing', dispatch_worker_id=p_worker_id, dispatch_started_at=now(), error_message=null where id=v_post.id;
    post_id := v_post.id; owner_id := v_post.user_id; connection_id := v_post.connection_id;
    content := v_post.content; image_url := v_post.image_url; video_filename := v_post.video_filename;
    return next;
  end loop;
end;
$$;

create or replace function public.kit_threads_complete_post(
  p_owner_id uuid, p_post_id uuid, p_worker_id text, p_success boolean,
  p_external_post_id text default null, p_permalink text default null, p_error_message text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  perform public.distribution_assert_admin_actor(p_owner_id);
  perform public.distribution_assert_worker_ref(p_worker_id);
  if p_success and (p_external_post_id is null or char_length(p_external_post_id) not between 1 and 128) then
    raise exception 'invalid external post id' using errcode='invalid_parameter_value';
  end if;
  update public.threads_posts set
    status=case when p_success then 'published' else 'failed' end,
    threads_post_id=case when p_success then p_external_post_id else null end,
    threads_permalink=case when p_success then left(p_permalink,2048) else null end,
    error_message=case when p_success then null else left(coalesce(p_error_message,'Threads publish failed'),500) end,
    dispatch_worker_id=null, dispatch_started_at=null
  where id=p_post_id and user_id=p_owner_id and status='publishing' and dispatch_worker_id=p_worker_id;
  get diagnostics v_count = row_count;
  return v_count=1;
end;
$$;

revoke all on function public.kit_threads_claim_due_posts(text,uuid,integer) from public, anon, authenticated;
revoke all on function public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text) from public, anon, authenticated;
grant execute on function public.kit_threads_claim_due_posts(text,uuid,integer) to service_role;
grant execute on function public.kit_threads_complete_post(uuid,uuid,text,boolean,text,text,text) to service_role;
