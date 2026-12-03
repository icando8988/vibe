-- ============================================================================
-- 통합 배포 — Threads live publish 요청의 원자적 최종 승인 (forward only)
-- QA-THREADS-LIVE-120 F1 수정 · 2026-11-18 · Claude(Backend)
-- 상태: 로컬 PGlite 대역으로만 검증. 실제 Supabase 미적용. 기존 migration·함수는 바꾸지 않는다.
-- 의존: 000000~160000, 20261118000000.
--
-- 문제(F1): 워커가 distribution_live_execution_context(재검사)와 distribution_advance_phase(publish_requested)를
--   서로 다른 트랜잭션으로 불렀다. advance_phase는 같은 잠금 안에서 취소만 다시 보므로, 그 사이에 커밋된 승인 철회·
--   보관·새 리비전/원문 버전·연결 철회·소유자 권한 상실이 있어도 publish가 나갈 수 있었다.
--
-- 수정: distribution_request_live_publish 하나의 트랜잭션에서
--   1) 잠금 — 아래 순서로 행 잠금을 잡은 뒤에 검사한다(READ COMMITTED: 잠금 뒤 문장은 그 전에 커밋된 변경을 본다).
--      a. distribution_jobs           FOR UPDATE  (lock_job — 취소·재예약·다른 워커 결과와 직렬화)
--      b. distribution_job_attempts   FOR UPDATE  (현재 attempt)
--      c. distribution_contents       FOR SHARE   (원문 버전 추가·원문 승인 결정/철회·원문 보관이 FOR UPDATE로 잡는 행)
--      d. distribution_channel_drafts FOR SHARE   (리비전 추가·리비전 승인 결정/철회·초안 보관이 FOR UPDATE로 잡는 행)
--      e. distribution_channel_connections FOR SHARE (철회·재인증 표시·재연결(credential 교체)이 FOR UPDATE로 잡는 행)
--      f. 소유자 profiles·role_assignments(admin) FOR SHARE (승인 상태 변경·admin 행 삭제와 직렬화)
--      기존 변경 경로는 contents → drafts 순서로 잠그고 jobs를 잠그지 않는다. 이 함수는 jobs → attempts → contents → drafts
--      → connections → owner 순서이며, 변경 경로가 jobs를 기다리지 않으므로 교착 순환이 생기지 않는다.
--   2) 검사 — lease 보유·미만료, live·threads, 현재 pending attempt, attempt가 ready + FINISHED + 기대 컨테이너 ID,
--      기대 연결 ID = 작업 대상 연결, 취소 요청 없음, distribution_job_basis_problem, distribution_live_gate,
--      distribution_live_connection_problem.
--   3) 통과하면 같은 트랜잭션에서 기존 distribution_advance_phase(publish_requested)를 호출해 요청을 기록한다.
--      문제가 있으면 아무것도 쓰지 않고 {authorized:false, problem}을 돌려준다(워커가 기존 complete_attempt로 닫는다).
--
-- 기준 시점(cutoff): 이 트랜잭션의 커밋이 publish 승인 시점이다.
--   * 이 함수가 잠금을 잡기 전에 커밋된 철회·취소·연결 변경은 반드시 보이고 publish는 승인되지 않는다.
--   * 잠금을 잡은 뒤 시작된 변경은 이 트랜잭션이 끝날 때까지 기다린다. 그 변경은 승인 뒤의 일이며 이미 기록된 publish 요청을
--     되돌리지 않는다(기존 계약: publish 요청 기록 후 취소는 존중되지 않음과 같다).
--   * live gate는 함수 정의라 행 잠금 대상이 아니다. 교체(DDL) 시점 기준으로 이 트랜잭션이 본 정의를 따른다.
-- 응답 계약: 워커는 {authorized:true}를 받았을 때만 publish HTTP를 보낸다. 오류·응답 유실·형식 불명이면 보내지 않는다.
--   응답 유실 뒤 실제로 커밋됐다면 lease 만료 회수가 unknown(LEASE_EXPIRED_AFTER_PUBLISH_REQUEST)으로 분류한다
--   (게시 0건이어도 대사 필요 — QA F4).
-- distribution_live_gate는 그대로 false다.
-- ============================================================================

create or replace function public.distribution_request_live_publish(
  p_job_id uuid,
  p_attempt_id uuid,
  p_worker_id text,
  p_expected_container_id text,
  p_expected_connection_id uuid,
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
  v_att public.distribution_job_attempts;
  v_owner uuid;
  v_problem text;
  v_version integer;
begin
  perform public.distribution_assert_worker_ref(p_worker_id);
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'lease_seconds must be 30..900' using errcode = 'invalid_parameter_value';
  end if;
  if p_expected_container_id is null or p_expected_connection_id is null then
    raise exception 'expected container and connection are required' using errcode = 'invalid_parameter_value';
  end if;

  -- a. 작업
  v_job := public.distribution_lock_job(p_job_id, null);
  if v_job.status <> 'dispatching' or v_job.lease_owner is distinct from p_worker_id or v_job.lease_expires_at <= now() then
    raise exception 'LEASE_NOT_HELD: worker does not hold a valid lease on job %', p_job_id using errcode = 'lock_not_available';
  end if;
  if v_job.mode <> 'live' or v_job.channel <> 'threads' then
    raise exception 'MODE_MISMATCH: threads live publish request only' using errcode = 'check_violation';
  end if;
  -- b. 현재 attempt
  select * into v_att from public.distribution_job_attempts a
  where a.id = p_attempt_id and a.job_id = p_job_id and a.attempt_no = v_job.attempts
  for update;
  if not found or v_att.outcome <> 'pending' then
    raise exception 'attempt % is not the current pending attempt', p_attempt_id using errcode = 'check_violation';
  end if;
  if v_att.publish_requested_at is not null then
    raise exception 'PUBLISH_ALREADY_REQUESTED: publish request was already recorded for this attempt' using errcode = 'check_violation';
  end if;
  if v_att.phase_reached <> 'ready' or v_att.container_status is distinct from 'FINISHED'
     or v_att.provider_container_id is distinct from p_expected_container_id then
    raise exception 'CONTAINER_NOT_READY: expected FINISHED container at ready' using errcode = 'check_violation';
  end if;

  -- c·d. 원문·초안 (변경 경로와 같은 행)
  perform 1 from public.distribution_contents c where c.id = v_job.content_id for share;
  perform 1 from public.distribution_channel_drafts d where d.id = v_job.draft_id for share;
  -- e. 연결
  if v_job.target_connection_id is not null then
    select c.owner_id into v_owner from public.distribution_channel_connections c where c.id = v_job.target_connection_id for share;
  end if;
  -- f. 소유자
  if v_owner is not null then
    perform 1 from public.profiles p where p.id = v_owner for share;
    perform 1 from public.role_assignments ra where ra.user_id = v_owner and ra.role = 'admin' for share;
  end if;

  -- 2. 검사(잠금 뒤 — 그 전에 커밋된 변경이 보인다)
  if v_job.target_connection_id is distinct from p_expected_connection_id then
    v_problem := 'connection_changed';
  elsif v_job.cancel_requested_at is not null then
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
    return pg_catalog.jsonb_build_object('authorized', false, 'problem', v_problem);
  end if;

  -- 3. 같은 트랜잭션에서 publish 요청 기록(기존 함수 — 가드·이벤트·불변식 그대로)
  v_version := public.distribution_advance_phase(p_job_id, p_attempt_id, p_worker_id, 'publish_requested', null, null, p_lease_seconds);
  return pg_catalog.jsonb_build_object('authorized', true, 'job_version', v_version);
end;
$$;

revoke all on function public.distribution_request_live_publish(uuid, uuid, text, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.distribution_request_live_publish(uuid, uuid, text, text, uuid, integer) to service_role;
