-- ============================================================================
-- 통합 배포 — Threads 텍스트 live 워커용 선점·실행 시점 재검사 RPC (forward only)
-- LIVE-WORKER-029 · 2026-11-18 · Claude(Backend)
-- 상태: 로컬 PGlite 대역으로만 검증. 실제 Supabase 미적용(적용은 별도 승인). 기존 migration·함수는 바꾸지 않는다.
-- 의존: 000000~160000.
--
-- 왜 필요한가
--   * distribution_claim_jobs는 채널·모드를 가리지 않고 집는다 → Threads 텍스트 워커가 Instagram·dry_run 작업을 잡을 수 있다.
--     distribution_claim_threads_live_job은 mode=live·channel=threads만, claim_jobs와 같은 규칙(근거 재검사·live gate·
--     같은 hold 매핑·lease 재개 T6)으로 1건 선점한다. 여기에 대상 연결 검사(reauth_required hold)를 더한다.
--   * 실행 시점 재검사: 선점 뒤 컨테이너 생성 전·publish 요청 전에 워커가 distribution_live_execution_context를 다시 부른다.
--     lease 보유·현재 attempt·취소 요청·승인/최신성(distribution_job_basis_problem)·live gate·대상 연결(소유자 D1·connected·
--     계정 일치·미만료·credential 존재·게시 scope)을 한 번에 확인하고, 실행에 필요한 리비전 본문과 연결 식별자만 돌려준다.
--     토큰·암호문은 돌려주지 않는다(credential은 기존 distribution_read_channel_credential로 따로 읽는다).
--     이 함수는 상태를 바꾸지 않는다. 문제가 있으면 problem 코드를 돌려주고, 워커가 기존 complete_attempt로 시도를 닫는다
--     (dispatching 작업에는 hold를 걸 수 없다 — distribution_jobs_hold_status).
--   * live gate(distribution_live_gate)는 그대로 false다 → 이 migration을 적용해도 live 작업은 생성·선점되지 않는다(fail closed).
-- ============================================================================

-- 대상 연결 문제(내부 helper). null = 문제 없음.
create or replace function public.distribution_live_connection_problem(p_job public.distribution_jobs)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v public.distribution_channel_connections%rowtype;
  v_key_version integer;
begin
  if p_job.target_connection_id is null or p_job.target_external_account_id is null then
    return 'connection_missing';
  end if;
  select * into v from public.distribution_channel_connections c where c.id = p_job.target_connection_id;
  if not found then return 'connection_missing'; end if;
  if v.channel is distinct from p_job.channel or v.provider_account_id is distinct from p_job.target_external_account_id then
    return 'connection_mismatch';
  end if;
  if v.status = 'revoked' then return 'connection_revoked'; end if;
  if v.status <> 'connected' then return 'reauth_required'; end if;
  if v.expires_at <= now() then return 'credential_expired'; end if;
  if not ('threads_content_publish' = any (v.scopes)) then return 'scope_missing'; end if;
  select k.key_version into v_key_version from public.distribution_channel_credentials k where k.connection_id = v.id;
  if not found or v_key_version is distinct from v.key_version then return 'credential_missing'; end if;
  -- 연결 소유자 D1(admin 역할 + approved). distribution_read_channel_credential도 같은 검사를 다시 한다.
  if not exists (
    select 1 from public.role_assignments ra join public.profiles p on p.id = ra.user_id
    where ra.user_id = v.owner_id and ra.role = 'admin' and p.approval_status = 'approved'
  ) then
    return 'owner_not_admin';
  end if;
  return null;
end;
$$;

-- Threads live 1건 선점. 반환: {claimed:false} | {claimed:true, job_id, attempt_id, attempt_no, resumed}
create or replace function public.distribution_claim_threads_live_job(
  p_worker_id text,
  p_lease_seconds integer default 120
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_job public.distribution_jobs;
  v_problem text;
  v_attempt_id uuid;
begin
  perform public.distribution_assert_worker_ref(p_worker_id);
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'lease_seconds must be 30..900' using errcode = 'invalid_parameter_value';
  end if;

  for v_job in
    select j.*
    from public.distribution_jobs j
    where j.mode = 'live' and j.channel = 'threads'
      and ((j.status = 'scheduled' and j.hold_reason is null and not j.reconciliation_required
            and coalesce(j.scheduled_at, j.created_at) <= now())
        or (j.status = 'dispatching' and j.lease_expires_at <= now()
            and j.phase in ('container_created', 'processing', 'ready')))
    order by coalesce(j.scheduled_at, j.created_at), j.id
    limit 20
    for update of j skip locked
  loop
    if v_job.status = 'scheduled' then
      v_problem := public.distribution_job_basis_problem(v_job.draft_revision_id, v_job.approval_id, v_job.content_approval_id);
      if v_problem is null and not public.distribution_live_gate(v_job.draft_revision_id) then
        v_problem := 'live_gate_closed';
      end if;
      if v_problem is null and public.distribution_live_connection_problem(v_job) is not null then
        v_problem := 'reauth_required';
      end if;
      if v_problem is not null then
        perform public.distribution_set_event_context('system', null, 'claim_precheck_hold', v_problem, p_worker_id);
        update public.distribution_jobs
           set hold_reason = case
                 when v_problem in ('approval_mismatch', 'approval_revoked') then 'approval_revoked'
                 when v_problem = 'live_gate_closed' then 'live_gate_closed'
                 when v_problem = 'reauth_required' then 'reauth_required'
                 else 'stale' end
         where id = v_job.id;
        continue;
      end if;

      perform public.distribution_set_event_context('worker', null, 'claimed', 'threads live worker', p_worker_id);
      update public.distribution_jobs
         set status = 'dispatching',
             attempts = v_job.attempts + 1,
             lease_owner = p_worker_id,
             lease_expires_at = now() + pg_catalog.make_interval(secs => p_lease_seconds),
             last_attempt_at = now()
       where id = v_job.id;
      insert into public.distribution_job_attempts (job_id, attempt_no, mode, channel, worker_ref)
      values (v_job.id, v_job.attempts + 1, v_job.mode, v_job.channel, p_worker_id)
      returning id into v_attempt_id;
      return pg_catalog.jsonb_build_object('claimed', true, 'job_id', v_job.id, 'attempt_id', v_attempt_id,
        'attempt_no', v_job.attempts + 1, 'resumed', false);
    else
      -- T6: 컨테이너 생성~ready에서 lease 만료 → publish 요청 전이므로 같은 attempt·같은 컨테이너로 재개
      select a.id into v_attempt_id
      from public.distribution_job_attempts a
      where a.job_id = v_job.id and a.attempt_no = v_job.attempts
        and a.outcome = 'pending' and a.publish_requested_at is null;
      if not found then
        continue;
      end if;
      perform public.distribution_set_event_context('worker', null, 'lease_resumed', 'threads live worker', p_worker_id);
      update public.distribution_jobs
         set lease_owner = p_worker_id,
             lease_expires_at = now() + pg_catalog.make_interval(secs => p_lease_seconds)
       where id = v_job.id;
      return pg_catalog.jsonb_build_object('claimed', true, 'job_id', v_job.id, 'attempt_id', v_attempt_id,
        'attempt_no', v_job.attempts, 'resumed', true);
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('claimed', false);
end;
$$;

-- 실행 시점 재검사 + 실행 입력(상태 변경 없음).
-- 반환: {ok:false, problem} | {ok:true, body, connection_id, owner_id, external_account_id, attempt_no, phase_reached,
--        provider_container_id, container_status}
-- problem: cancel_requested | revision_missing | archived | stale | approval_mismatch | approval_revoked | live_gate_closed |
--          connection_missing | connection_mismatch | connection_revoked | reauth_required | credential_expired |
--          scope_missing | credential_missing | owner_not_admin
create or replace function public.distribution_live_execution_context(
  p_job_id uuid,
  p_attempt_id uuid,
  p_worker_id text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_job public.distribution_jobs;
  v_att public.distribution_job_attempts;
  v_problem text;
  v_conn public.distribution_channel_connections%rowtype;
  v_body text;
begin
  perform public.distribution_assert_worker_ref(p_worker_id);
  v_job := public.distribution_lock_job(p_job_id, null);
  if v_job.status <> 'dispatching' or v_job.lease_owner is distinct from p_worker_id or v_job.lease_expires_at <= now() then
    raise exception 'LEASE_NOT_HELD: worker does not hold a valid lease on job %', p_job_id using errcode = 'lock_not_available';
  end if;
  if v_job.mode <> 'live' or v_job.channel <> 'threads' then
    raise exception 'MODE_MISMATCH: threads live worker handles live threads jobs only' using errcode = 'check_violation';
  end if;
  select * into v_att from public.distribution_job_attempts a
  where a.id = p_attempt_id and a.job_id = p_job_id and a.attempt_no = v_job.attempts;
  if not found or v_att.outcome <> 'pending' then
    raise exception 'attempt % is not the current pending attempt', p_attempt_id using errcode = 'check_violation';
  end if;

  if v_job.cancel_requested_at is not null then
    v_problem := 'cancel_requested';
  end if;
  if v_problem is null then
    v_problem := public.distribution_job_basis_problem(v_job.draft_revision_id, v_job.approval_id, v_job.content_approval_id);
  end if;
  if v_problem is null and not public.distribution_live_gate(v_job.draft_revision_id) then
    v_problem := 'live_gate_closed';
  end if;
  if v_problem is null then
    v_problem := public.distribution_live_connection_problem(v_job);
  end if;
  if v_problem is not null then
    return pg_catalog.jsonb_build_object('ok', false, 'problem', v_problem);
  end if;

  select * into v_conn from public.distribution_channel_connections c where c.id = v_job.target_connection_id;
  select r.body into v_body from public.distribution_draft_revisions r where r.id = v_job.draft_revision_id;
  return pg_catalog.jsonb_build_object(
    'ok', true,
    'body', v_body,
    'connection_id', v_conn.id,
    'owner_id', v_conn.owner_id,
    'external_account_id', v_conn.provider_account_id,
    'attempt_no', v_att.attempt_no,
    'phase_reached', v_att.phase_reached,
    'provider_container_id', v_att.provider_container_id,
    'container_status', v_att.container_status);
end;
$$;

revoke all on function public.distribution_live_connection_problem(public.distribution_jobs)
  from public, anon, authenticated, service_role;
revoke all on function public.distribution_claim_threads_live_job(text, integer) from public, anon, authenticated;
revoke all on function public.distribution_live_execution_context(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.distribution_claim_threads_live_job(text, integer) to service_role;
grant execute on function public.distribution_live_execution_context(uuid, uuid, text) to service_role;
