-- =====================================================================
-- 관리자 권한 승인 관리(BE-ADMIN-ROLE-APPROVAL-20261203, Master msg_ad0a7e82bdae)
--
-- 범위: admin 역할 행이 있는 계정(관리자 권한 요청 계정)만. 일반 회원 상태는 다루지 않는다
--       (일반 회원은 메일 인증 뒤 자동 활성 정책 유지).
--
-- 하는 일
--   A. public.admin_list_role_requests(p_actor_id): 승인 관리자에게 admin 역할 계정 목록
--      (메일, 승인 상태, 역할 부여·가입·인증 시각, 상태 변경 시각)을 돌려준다. 승인 전 계정이 먼저.
--   B. public.admin_decide_role_request(p_actor_id, p_user_id, p_decision, p_expected_status, p_reason):
--      approve  : pending·active·rejected·suspended → approved
--      reject   : pending → rejected(역할 행 유지, 목록에 거절로 남음)
--                 active(이미 활성인 일반 회원) → 회원 상태는 그대로 두고 admin 역할 행만 지움(요청 거둠)
--      suspend  : approved → suspended
--      바꿀 때마다 감사 기록(public.audit_events) 한 줄.
--
-- 지키는 것
--   * 두 함수 모두 service_role만 실행한다. 앱 서버가 세션으로 승인 관리자(role=admin AND approved)를
--     확인한 뒤 actor id를 넘기고, 함수가 distribution_assert_admin_actor로 다시 확인한다.
--   * 자기 자신은 바꿀 수 없다. 그래서 바꾸는 사람이 늘 승인 관리자로 남아 승인 관리자가 0명이 되지 않는다.
--   * 화면에 보인 상태(p_expected_status)와 지금 상태가 다르면 바꾸지 않는다(동시 처리 보호).
--   * 거절·정지 사유 필수(1~200자). 감사 기록에는 이전·이후 상태만 넣고 메일은 넣지 않는다.
--
-- 의존: 운영 기준(1ad9d15)만으로 동작한다. 'active' 분기는 가입 묶음(20261202010000)이 있을 때만 쓰인다.
-- =====================================================================

create or replace function public.admin_list_role_requests(p_actor_id uuid)
returns table (
  user_id uuid,
  email text,
  approval_status text,
  role_granted_at timestamptz,
  created_at timestamptz,
  email_confirmed_at timestamptz,
  approval_changed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return query
    select p.id,
           u.email::text,
           p.approval_status,
           ra.granted_at,
           p.created_at,
           u.email_confirmed_at,
           p.approval_changed_at
    from public.role_assignments ra
    join public.profiles p on p.id = ra.user_id
    join auth.users u on u.id = ra.user_id
    where ra.role = 'admin'
    order by (p.approval_status <> 'approved') desc, ra.granted_at desc
    limit 200;
end;
$$;

create or replace function public.admin_decide_role_request(
  p_actor_id uuid,
  p_user_id uuid,
  p_decision text,
  p_expected_status text,
  p_reason text default null
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_current text;
  v_next text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_role_removed boolean := false;
begin
  -- Lock both profiles in the same order before checking the actor. Concurrent
  -- decisions cannot suspend both administrators based on stale approval states.
  perform 1
  from public.profiles p
  where p.id in (p_actor_id, p_user_id)
  order by p.id
  for update;
  perform public.distribution_assert_admin_actor(p_actor_id);

  if p_user_id is null then
    raise exception 'account id is required' using errcode = 'invalid_parameter_value';
  end if;
  if p_user_id = p_actor_id then
    raise exception 'cannot decide own request' using errcode = 'insufficient_privilege';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'suspend') then
    raise exception 'invalid decision' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision in ('reject', 'suspend') and v_reason is null then
    raise exception 'reason is required' using errcode = 'invalid_parameter_value';
  end if;
  if v_reason is not null and char_length(v_reason) > 200 then
    raise exception 'reason is too long' using errcode = 'invalid_parameter_value';
  end if;

  select p.approval_status into v_current
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found then
    raise exception 'account not found' using errcode = 'no_data_found';
  end if;
  if not exists (select 1 from public.role_assignments ra where ra.user_id = p_user_id and ra.role = 'admin') then
    raise exception 'not an admin role request' using errcode = 'insufficient_privilege';
  end if;
  if p_expected_status is null or v_current <> p_expected_status then
    raise exception 'status changed meanwhile' using errcode = 'serialization_failure';
  end if;

  if p_decision = 'approve' and v_current in ('pending', 'active', 'rejected', 'suspended') then
    v_next := 'approved';
  elsif p_decision = 'reject' and v_current = 'pending' then
    v_next := 'rejected';
  elsif p_decision = 'reject' and v_current = 'active' then
    v_next := 'active';
    v_role_removed := true;
  elsif p_decision = 'suspend' and v_current = 'approved' then
    v_next := 'suspended';
  else
    raise exception 'transition not allowed' using errcode = 'invalid_parameter_value';
  end if;

  if v_role_removed then
    delete from public.role_assignments where user_id = p_user_id and role = 'admin';
  else
    update public.profiles
       set approval_status = v_next,
           approval_changed_by = p_actor_id,
           approval_changed_at = now()
     where id = p_user_id;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'admin_role.' || p_decision, 'profile', p_user_id::text, v_reason,
          jsonb_build_object('from', v_current, 'to', v_next, 'role_removed', v_role_removed));

  return v_next;
end;
$$;

revoke all on function public.admin_list_role_requests(uuid) from public, anon, authenticated;
revoke all on function public.admin_decide_role_request(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_list_role_requests(uuid) to service_role;
grant execute on function public.admin_decide_role_request(uuid, uuid, text, text, text) to service_role;
