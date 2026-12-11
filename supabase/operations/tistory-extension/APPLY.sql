-- 티스토리 확장 APPLY. 4번(블로그 사진·인계) APPLY·POSTCHECK 뒤, 앱 배포 전에 한 번.
-- 멈춤(아무것도 안 바뀜): 앞 묶음 없음 · 티스토리 표·함수·색인이 하나라도 이미 있음.
-- 가운데는 supabase/migrations/20261211170000_tistory_extension.sql 바이트 그대로다. 게시 스위치는 건드리지 않는다.
begin;
do $guard$
begin
  if not ((select count(*) from (values ('publish_hub_handoffs'), ('publish_hub_targets')) v(t) where to_regclass('public.' || v.t) is not null) = 2
    and (select count(*) from (values ('publish_hub_fail(text, text)'), ('publish_hub_live_gate(text)'), ('publish_hub_resolve(uuid, uuid, integer, text, text, text)')) v(s) where to_regprocedure('public.' || v.s) is not null) = 3) then
    raise exception '티스토리 확장 APPLY 멈춤: 블로그 사진·인계(4번)와 허브 함수가 먼저 있어야 합니다.' using errcode = 'check_violation';
  end if;
  if ((select count(*) from (values ('tistory_extension_connections'), ('tistory_extension_jobs')) v(t) where to_regclass('public.' || v.t) is not null) > 0 or (select count(*) from (values ('tistory_extension_web(uuid, text, jsonb)'), ('tistory_extension_request(text, text, uuid, jsonb)')) v(s) where to_regprocedure('public.' || v.s) is not null) > 0 or to_regclass('public.tistory_extension_jobs_by_user') is not null) then
    raise exception '티스토리 확장 APPLY 멈춤: 티스토리 표·함수가 이미 있습니다(PRECHECK로 상태 확인).' using errcode = 'check_violation';
  end if;
end;
$guard$;
-- 티스토리 확장은 사이트 관리자와 해당 관리자의 티스토리 블로그를 연결한다.
create table public.tistory_extension_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  blog_name text not null check (blog_name ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '90 days')
);

create table public.tistory_extension_jobs (
  target_id uuid primary key references public.publish_hub_targets(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  blog_name text not null,
  package_hash text not null,
  target_version integer not null,
  state text not null check (state in ('queued', 'active', 'ready', 'publishing', 'published', 'failed', 'uncertain')),
  run_id uuid,
  lease_until timestamptz,
  url text,
  error_message text,
  hub_confirmed boolean,
  updated_at timestamptz not null default now()
);
create index tistory_extension_jobs_by_user on public.tistory_extension_jobs(user_id, state, updated_at);

alter table public.tistory_extension_connections enable row level security;
alter table public.tistory_extension_jobs enable row level security;
revoke all on public.tistory_extension_connections, public.tistory_extension_jobs from public, anon, authenticated, service_role;

create or replace function public.tistory_extension_web(
  p_actor uuid, p_action text, p_data jsonb default '{}'::jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_connection public.tistory_extension_connections%rowtype;
  v_target public.publish_hub_targets%rowtype;
  v_handoff public.publish_hub_handoffs%rowtype;
  v_target_id uuid;
begin
  perform public.distribution_assert_admin_actor(p_actor);
  select * into v_connection from public.tistory_extension_connections where user_id = p_actor;
  if p_action = 'read' then
    return jsonb_build_object('ok', true, 'blogName', v_connection.blog_name, 'expired', coalesce(v_connection.expires_at <= now(), false),
      'jobs', coalesce((select jsonb_agg(x.job order by x.updated_at desc) from (
        select j.updated_at, jsonb_build_object('id', j.target_id, 'title', h.title, 'state',
          case when (j.state = 'queued' and j.updated_at < now() - interval '30 minutes')
                    or (j.state in ('active', 'ready') and j.lease_until <= now()) then 'failed' else j.state end,
          'url', j.url, 'hubConfirmed', j.hub_confirmed) job
          from public.tistory_extension_jobs j join public.publish_hub_handoffs h on h.target_id = j.target_id
         where j.user_id = p_actor order by j.updated_at desc limit 10
      ) x), '[]'::jsonb));
  elsif p_action = 'connect' then
    if coalesce(p_data ->> 'blogName', '') !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
       or coalesce(p_data ->> 'tokenHash', '') !~ '^[0-9a-f]{64}$' then
      return public.publish_hub_fail('INVALID_INPUT', '티스토리 블로그 주소를 확인해 주세요.');
    end if;
    if exists (select 1 from public.tistory_extension_jobs j where j.user_id = p_actor
               and j.state in ('publishing', 'uncertain') and j.blog_name <> p_data ->> 'blogName') then
      return public.publish_hub_fail('CONFLICT', '발행 결과를 확인한 뒤 블로그를 변경해 주세요.');
    end if;
    insert into public.tistory_extension_connections(user_id, blog_name, token_hash)
    values (p_actor, p_data ->> 'blogName', p_data ->> 'tokenHash')
    on conflict (user_id) do update set blog_name = excluded.blog_name, token_hash = excluded.token_hash,
      expires_at = excluded.expires_at;
    return jsonb_build_object('ok', true);
  elsif p_action = 'enqueue' then
    if not public.publish_hub_live_gate('tistory') then
      return public.publish_hub_fail('DISABLED', '티스토리 게시 스위치를 확인해 주세요.');
    end if;
    if v_connection.user_id is null or v_connection.expires_at <= now() then
      return public.publish_hub_fail('NOT_CONNECTED', '티스토리 메뉴에서 먼저 블로그를 연결해 주세요.');
    end if;
    if coalesce(p_data ->> 'targetId', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      return public.publish_hub_fail('INVALID_INPUT', '글 번호를 확인해 주세요.');
    end if;
    v_target_id := (p_data ->> 'targetId')::uuid;
    select t.* into v_target from public.publish_hub_targets t join public.publish_hub_items i on i.id = t.item_id
     where t.id = v_target_id and t.platform = 'tistory' and t.status = 'needs_human'
       and i.created_by = p_actor and i.archived_at is null for update of t;
    if not found then return public.publish_hub_fail('NOT_FOUND', '발행할 본인 글을 찾지 못했습니다.'); end if;
    select * into v_handoff from public.publish_hub_handoffs where target_id = v_target.id;
    if not found or v_handoff.package_hash is distinct from p_data ->> 'packageHash' then
      return public.publish_hub_fail('CONFLICT', '글이 바뀌었습니다. 새로고침해 확인해 주세요.');
    end if;
    insert into public.tistory_extension_jobs(target_id, user_id, blog_name, package_hash, target_version, state)
    values (v_target.id, p_actor, v_connection.blog_name, v_handoff.package_hash, v_target.version, 'queued')
    on conflict (target_id) do update set blog_name = excluded.blog_name, package_hash = excluded.package_hash,
      target_version = excluded.target_version, state = 'queued', run_id = null, lease_until = null,
      error_message = null, updated_at = now()
    where tistory_extension_jobs.user_id = p_actor and (
      tistory_extension_jobs.state = 'failed'
      or (tistory_extension_jobs.state = 'queued' and tistory_extension_jobs.updated_at < now() - interval '30 minutes')
      or (tistory_extension_jobs.state in ('active', 'ready') and tistory_extension_jobs.lease_until <= now())
    );
    if not found then return public.publish_hub_fail('CONFLICT', '이미 보낸 글입니다. 티스토리 메뉴에서 상태를 확인해 주세요.'); end if;
    return jsonb_build_object('ok', true);
  end if;
  return public.publish_hub_fail('INVALID_INPUT', '지원하지 않는 동작입니다.');
end;
$$;

create or replace function public.tistory_extension_request(
  p_hash text, p_action text, p_target uuid, p_data jsonb default '{}'::jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_conn public.tistory_extension_connections%rowtype;
  v_job public.tistory_extension_jobs%rowtype;
  v_target public.publish_hub_targets%rowtype;
  v_handoff public.publish_hub_handoffs%rowtype;
  v_url text;
  v_synced boolean;
begin
  select * into v_conn from public.tistory_extension_connections where token_hash = p_hash and expires_at > now();
  if not found or not exists (select 1 from public.profiles p join public.role_assignments r on r.user_id = p.id
    where p.id = v_conn.user_id and p.approval_status = 'approved' and r.role = 'admin') then
    return public.publish_hub_fail('DENIED', '티스토리 확장 연결 코드를 확인해 주세요.');
  end if;
  if p_action = 'whoami' then
    return jsonb_build_object('ok', true, 'blogName', v_conn.blog_name);
  elsif p_action = 'task' then
    if p_data ->> 'blogName' is distinct from v_conn.blog_name or not public.publish_hub_live_gate('tistory') then
      return jsonb_build_object('ok', true, 'task', null);
    end if;
    with selected as (
      select j.target_id from public.tistory_extension_jobs j
        join public.publish_hub_targets t on t.id = j.target_id
        join public.publish_hub_items i on i.id = t.item_id
        join public.publish_hub_handoffs h on h.target_id = t.id
      where j.user_id = v_conn.user_id and j.blog_name = v_conn.blog_name and j.state = 'queued'
        and j.updated_at >= now() - interval '30 minutes' and i.archived_at is null
        and t.status = 'needs_human' and t.version = j.target_version and h.package_hash = j.package_hash
      order by j.updated_at, j.target_id limit 1 for update of j skip locked
    )
    update public.tistory_extension_jobs j set state = 'active', run_id = gen_random_uuid(),
          lease_until = now() + interval '2 minutes', updated_at = now()
      from selected where j.target_id = selected.target_id returning j.* into v_job;
    if not found then return jsonb_build_object('ok', true, 'task', null); end if;
    select * into v_handoff from public.publish_hub_handoffs where target_id = v_job.target_id;
    return jsonb_build_object('ok', true, 'task', jsonb_build_object(
      'id', v_job.target_id, 'runId', v_job.run_id, 'leaseSeconds', 120, 'title', v_handoff.title,
      'html', v_handoff.html, 'tags', v_handoff.tags, 'blogName', v_job.blog_name));
  end if;

  select * into v_target from public.publish_hub_targets where id = p_target for update;
  select * into v_job from public.tistory_extension_jobs where target_id = p_target and user_id = v_conn.user_id
    and blog_name = v_conn.blog_name and run_id::text = p_data ->> 'runId' for update;
  if not found then return public.publish_hub_fail('CONFLICT', '현재 발행 실행과 다릅니다.'); end if;
  select * into v_handoff from public.publish_hub_handoffs where target_id = p_target;
  if p_action = 'heartbeat' and (v_job.state = 'publishing' or (v_job.state in ('active', 'ready') and v_job.lease_until > now())) then
    if v_job.state <> 'publishing' then
      update public.tistory_extension_jobs set lease_until = now() + interval '2 minutes' where target_id = p_target;
    end if;
  elsif p_action = 'input-result' and v_job.state in ('active', 'ready') and v_job.lease_until > now() then
    if p_data ->> 'status' = 'failed' then
      v_job.state := 'failed';
    elsif p_data ->> 'status' in ('completed', 'publish_ready') then
      v_job.state := 'ready';
    else
      return public.publish_hub_fail('INVALID_INPUT', '입력 결과를 확인해 주세요.');
    end if;
  elsif p_action = 'arm' and v_job.state = 'ready' and v_job.lease_until > now()
      and p_data ->> 'blogName' = v_job.blog_name and public.publish_hub_live_gate('tistory')
      and v_target.status = 'needs_human' and v_target.version = v_job.target_version
      and v_handoff.package_hash = v_job.package_hash
      and exists (select 1 from public.publish_hub_items i where i.id = v_target.item_id
                   and i.archived_at is null and i.created_by = v_conn.user_id) then
    v_job.state := 'publishing';
  elsif p_action = 'published' and v_job.state in ('publishing', 'uncertain', 'published') then
    v_url := p_data ->> 'url';
    if v_url is null or char_length(v_url) > 700
       or v_url !~ ('^https://' || v_job.blog_name || '\.tistory\.com/([1-9][0-9]*|entry/[^/?#[:space:]]+)$')
       or (v_job.state = 'published' and v_url <> v_job.url) then
      return public.publish_hub_fail('INVALID_INPUT', '연결된 블로그의 실제 게시 주소를 확인해 주세요.');
    end if;
    if v_job.state <> 'published' then
      if v_target.platform = 'tistory' and v_target.status = 'needs_human' and v_target.version = v_job.target_version then
        v_synced := coalesce((public.publish_hub_resolve(v_conn.user_id, p_target, v_job.target_version, 'mark_published', v_url, null) ->> 'ok')::boolean, false);
      else
        v_synced := v_target.status = 'published' and v_target.external_url = v_url;
      end if;
      v_job.hub_confirmed := v_synced;
      v_job.state := 'published';
      v_job.url := v_url;
    end if;
  elsif p_action = 'failed' and v_job.state in ('active', 'ready') then
    v_job.state := 'failed';
  elsif p_action = 'uncertain' and v_job.state in ('publishing', 'uncertain') then
    v_job.state := 'uncertain';
  elsif p_action <> 'status' or p_action is null then
    return public.publish_hub_fail('CONFLICT', '현재 상태에서 이 발행 동작을 할 수 없습니다.');
  end if;
  if p_action not in ('status', 'heartbeat') then
    update public.tistory_extension_jobs set state = v_job.state, url = v_job.url, hub_confirmed = v_job.hub_confirmed,
      error_message = case when v_job.state in ('failed', 'uncertain') then left(p_data ->> 'error', 300) else null end,
      updated_at = now() where target_id = p_target;
  end if;
  return jsonb_build_object('ok', true, 'title', v_handoff.title,
    'publication', jsonb_build_object('state', v_job.state, 'blogName', v_job.blog_name, 'url', v_job.url));
end;
$$;

revoke all on function public.tistory_extension_web(uuid, text, jsonb),
  public.tistory_extension_request(text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.tistory_extension_web(uuid, text, jsonb),
  public.tistory_extension_request(text, text, uuid, jsonb) to service_role;
commit;
