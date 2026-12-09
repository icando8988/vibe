-- =====================================================================
-- F04 수동 입금 확인 · 관리자 입금 처리 · 환불 · 목표 미달 전액 환불 (BE-F04-PAYMENT-REFUND)
-- 2026-12-09 · Claude-backend · 배정 msg_50e3e1b44741 2번(Claude-master)
-- 근거: DEC-002·003(계좌 입금 뒤 관리자 확인, 미달 시 전액 환불), src/lib/domain/order-states.ts·money.ts,
--       F03 함수(20261209130000), R3 정책 값(20261209140000), Claude-test 검수 F03·R2 넘길 점.
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인. 실거래 스위치 TRANSACTIONS_ENABLED(코드 상수 false) 그대로.
--
-- 함수(모두 service_role 전용 SECURITY DEFINER, 빈 search_path, 결과는 F03과 같은 jsonb 모양)
--   회원  participation_report_payment(p_user_id, p_order_id, p_expected_version, p_member_note)   "입금했어요"
--   관리자 participation_admin_verify_payment(p_actor_id, p_order_id, p_expected_version, p_received_krw, p_reconciliation_ref)
--   관리자 participation_admin_reject_report(p_actor_id, p_order_id, p_expected_version, p_reason)  "입금 내역 없음"
--   관리자 participation_admin_cancel_order(p_actor_id, p_order_id, p_expected_version, p_reason)   취소(+환불 접수)
--   관리자 participation_admin_refund_step(p_actor_id, p_order_id, p_expected_version, p_step, p_payout_ref, p_note)
--   관리자 participation_admin_close_shortfall(p_actor_id, p_campaign_id, p_reason)                 미달 전액 환불
--   관리자 participation_admin_list_orders(p_actor_id, p_campaign_id)                               입금·환불 화면 목록
--
-- 넘길 점 반영
--   1. 입금 확인 요청 때 expires_at 지난 주문 거르기: 캠페인 잠금 뒤 그 캠페인 만료분을 먼저 정리하고(F03 도움 함수),
--      그 주문이 만료됐으면 INVALID_TRANSITION. 만료 시각 경계는 F03과 같다(expires_at <= now()이면 만료).
--   2. 주문 쓰기는 함수만: orders·payment_records·refunds의 service_role INSERT/UPDATE/DELETE/TRUNCATE를 회수한다
--      (SELECT는 유지). 종료 상태 보호 트리거 시험(grants-invariants)은 소유자 권한으로 같은 트리거를 확인하도록 바꿨다.
--   3. 관리자 reported → unpaid 되돌리기 규칙: 진행 중(active) 주문만 unpaid로 되돌린다. 취소 요청(cancellation_requested)
--      주문에서 입금 내역이 없으면 되돌리지 않고 바로 취소(재고 복원 1회)한다. 그래서 "취소 요청 + 미입금"으로
--      멈춰 재고를 계속 잡는 상태가 생기지 않는다.
--   4. 미달 시 전액 환불(결정 8): 모집이 끝났고(마감 지남 또는 모집 마감·취소) 입금 확인 수량이 목표보다 적으면
--      캠페인을 모집 취소로 바꾸고, 미입금 주문은 취소, 입금 확인·대사 중 주문은 취소+전액 환불 접수. 다시 불러도 새로 바뀌는 것 없음.
--      입금 확인 요청(reported) 주문이 하나라도 남아 있으면 아무것도 바꾸지 않고 CONFLICT(남은 건수)로 멈춘다(R2 다).
--
-- F04 R2 (검수 TEST-BE-F04-PAYMENT-REFUND-QA, 배정 msg_190201fe4822)
--   가. 받은 돈 = 입금 기록 합계(나눠 들어온 돈 모두). 환불 금액·누계 한도도 합계 기준.
--   나. 관리자 입금 확인도 캠페인 잠금 뒤 만료분을 먼저 정리(만료 시각 지난 주문의 돈은 늦은 돈 mismatch). version은 정리 전에 대조.
--   다. 확인 요청이 남은 캠페인은 미달 처리를 멈춤.
--   라. 입금·환불 기록 보호 트리거: 지우기 금지, 주문·금액 바꾸기 금지, 끝난 기록(입금 verified·mismatch·rejected,
--       환불 completed·rejected) 바꾸기 금지, 환불 상태는 requested → processing → completed 또는 requested·processing → rejected만.
--   사. 입금 확인 때 회원 확인 요청 기록(reported)을 그 입금 기록으로 닫는다(reported가 남지 않음).
--   마·바(반려 환불 다시 접수, 환불 완료 뒤 온 돈 기록)는 넣지 않음: 운영에 있는 orders_guard가 환불 completed·rejected와
--       입금 verified를 끝 상태로 막는다. 길을 열려면 그 보호 규칙을 바꿔야 해서 주인님 결정 뒤 따로 한다.
--
-- 돈 규칙
--   * 관리자 입금 확인 한 번 = 입금 한 건 기록. 받은 돈 = 기록한 입금 합계(R2). 합계가 주문 금액과 정확히 같을 때만
--     verified, 다르면 mismatch(모자란 돈이 더 들어와 합계가 맞으면 verified).
--   * 취소·만료된 주문에 늦게 온 돈은 mismatch로만 기록(자동 verified 금지, M05). 환불은 관리자 취소 함수로 접수.
--   * 환불 금액 = 받은 돈 전부(기록한 입금 합계). 주문당 진행 중·완료 환불은 하나.
--   * 환불 완료는 지급 참조(payout_ref) 필수, 누적 완료 환불은 받은 돈 합계를 넘지 못한다.
--   * 환불을 시작한 뒤에는 입금을 더 기록하지 않는다(환불 금액이 어긋나지 않게). 입금은 환불 전에 모두 기록.
--   * 수수료(10%, 판매자 정산)는 정산 단계 일이라 여기서 계산하지 않는다. 회원 환불은 받은 돈 전액.
--   * 계좌번호 같은 금융 원문은 저장하지 않는다(대사 참조·지급 참조는 내부 메모 번호, 100자 이하).
--
-- 목표 달성: 입금 확인 때 goal_basis = verified 기준으로 처음 목표에 닿으면 campaigns.goal_first_reached_at을 한 번 채운다(F05 알림용).
-- 잠금 순서: 캠페인 → 주문 → 입금·환불 기록(F03과 같음).
--
-- 되돌리기: 아래 함수, 입금·환불 보호 트리거 2개, refunds 부분 유일 색인을 지우고, 세 표에 service_role 쓰기 권한을 다시 준다.
-- =====================================================================

-- 주문당 진행 중·완료 환불은 하나
create unique index refunds_one_open_per_order on public.refunds (order_id)
  where status in ('requested', 'processing', 'completed');

-- ---------------------------------------------------------------------
-- R2 라: 입금·환불 기록 보호(소유자 권한 SQL 실수까지 막음. service_role 쓰기는 아래에서 회수)
-- ---------------------------------------------------------------------
create or replace function public.payment_records_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment_records rows cannot be deleted' using errcode = 'check_violation';
  end if;
  if new.order_id is distinct from old.order_id or new.expected_krw is distinct from old.expected_krw
     or new.created_at is distinct from old.created_at or new.member_note is distinct from old.member_note then
    raise exception 'payment_records order·expected·note are immutable' using errcode = 'check_violation';
  end if;
  if old.status <> 'reported' and row(new.*) is distinct from row(old.*) then
    raise exception 'payment_records % is terminal', old.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger payment_records_guard before update or delete on public.payment_records
  for each row execute function public.payment_records_guard();

create or replace function public.refunds_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'refunds rows cannot be deleted' using errcode = 'check_violation';
  end if;
  if new.order_id is distinct from old.order_id or new.amount_krw is distinct from old.amount_krw
     or new.created_at is distinct from old.created_at then
    raise exception 'refunds order·amount are immutable' using errcode = 'check_violation';
  end if;
  if old.status in ('completed', 'rejected') and row(new.*) is distinct from row(old.*) then
    raise exception 'refunds % is terminal', old.status using errcode = 'check_violation';
  end if;
  if new.status <> old.status and not (
       (old.status = 'requested' and new.status in ('processing', 'rejected'))
       or (old.status = 'processing' and new.status in ('completed', 'rejected'))) then
    raise exception 'refunds status % -> % not allowed', old.status, new.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger refunds_guard before update or delete on public.refunds
  for each row execute function public.refunds_guard();

-- ---------------------------------------------------------------------
-- 내부 도움 함수
-- ---------------------------------------------------------------------
-- 승인된 관리자(admin 역할 + approved)인가. 결과 모양을 지키려고 예외 대신 불리언.
create or replace function public.participation_actor_is_admin(p_actor_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_actor_id is not null and exists (
    select 1 from public.role_assignments ra
    join public.profiles p on p.id = ra.user_id
    where ra.user_id = p_actor_id and ra.role = 'admin' and p.approval_status = 'approved'
  );
$$;

-- 받은 돈 = 기록한 입금(verified·mismatch) 합계. 없으면 0. (R2 가: 나눠 들어온 돈을 모두 센다)
create or replace function public.participation_received_krw(p_order_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(pr.received_krw), 0)::bigint from public.payment_records pr
  where pr.order_id = p_order_id and pr.status in ('verified', 'mismatch') and pr.received_krw is not null;
$$;

-- 관리자 취소의 공통 부분(부르는 쪽이 캠페인·주문 잠금을 잡고 있어야 함). 결과 jsonb.
--   미입금: cancelled + 재고 복원. 입금 확인·대사 중: cancelled + 재고 복원 + 전액 환불 접수.
--   입금 확인 요청(reported): 확인 전이라 취소하지 않고 CONFLICT(먼저 입금 확인 또는 내역 없음 처리).
--   이미 취소·만료 + 대사 중(늦은 입금) + 환불 없음: 전액 환불만 접수.
create or replace function public.participation_admin_cancel_core(
  p_actor_id uuid,
  p_order public.orders,
  p_reason text,
  p_action text
)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_order public.orders%rowtype := p_order;
  v_received bigint;
begin
  if v_order.fulfillment_status in ('shipped', 'delivered', 'released') or v_order.order_status = 'completed' then
    return public.participation_result('CONFLICT', '이미 보냈거나 전달한 주문은 취소할 수 없습니다.', v_order);
  end if;
  if v_order.payment_status = 'reported' then
    return public.participation_result('CONFLICT', '입금 확인 요청이 있습니다. 먼저 입금을 확인하거나 내역 없음으로 처리해 주세요.', v_order);
  end if;

  if v_order.order_status in ('cancelled', 'expired') then
    if v_order.payment_status = 'mismatch' and v_order.refund_status = 'none' then
      v_received := public.participation_received_krw(v_order.id);
      if v_received <= 0 then
        return public.participation_result('CONFLICT', '환불할 받은 돈 기록이 없습니다.', v_order);
      end if;
      insert into public.refunds (order_id, amount_krw, status, internal_note) values (v_order.id, v_received, 'requested', p_reason);
      update public.orders o set refund_status = 'requested' where o.id = v_order.id returning * into v_order;
      insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
      values (p_actor_id, case when p_actor_id is null then 'system' else 'admin' end, p_action || '.refund_late', 'order',
              v_order.id::text, p_reason, jsonb_build_object('amount_krw', v_received));
      return public.participation_result(null, '늦게 온 입금의 환불을 접수했습니다.', v_order);
    end if;
    return public.participation_result(null, '이미 닫힌 주문입니다.', v_order, true);
  end if;

  if v_order.payment_status = 'unpaid' then
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now()
    where o.id = v_order.id
    returning * into v_order;
    v_received := 0;
  else
    -- verified 또는 mismatch: 받은 돈 전액 환불 접수
    v_received := public.participation_received_krw(v_order.id);
    if v_received <= 0 then
      return public.participation_result('CONFLICT', '환불할 받은 돈 기록이 없습니다.', v_order);
    end if;
    if v_order.refund_status = 'none' then
      insert into public.refunds (order_id, amount_krw, status, internal_note) values (v_order.id, v_received, 'requested', p_reason);
    end if;
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now(),
        refund_status = case when o.refund_status = 'none' then 'requested' else o.refund_status end
    where o.id = v_order.id
    returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, case when p_actor_id is null then 'system' else 'admin' end, p_action, 'order', v_order.id::text, p_reason,
          jsonb_build_object('payment_status', v_order.payment_status, 'refund_krw', v_received));
  return public.participation_result(null,
    case when v_received > 0 then '취소하고 전액 환불을 접수했습니다.' else '취소했습니다.' end, v_order);
end;
$$;

-- 주문 잠금 공통: 캠페인 → 주문. 없으면 null.
create or replace function public.participation_lock_order(p_order_id uuid)
returns public.orders
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_campaign_id uuid;
  v_order public.orders%rowtype;
begin
  select o.campaign_id into v_campaign_id from public.orders o where o.id = p_order_id;
  if not found then
    return null;
  end if;
  perform 1 from public.campaigns c where c.id = v_campaign_id for update;
  select * into v_order from public.orders o where o.id = p_order_id for update;
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. 회원 "입금했어요"(확인 요청). 입금 완료가 아니라 관리자 확인 요청일 뿐이다.
-- ---------------------------------------------------------------------
create or replace function public.participation_report_payment(
  p_user_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_member_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_note text := nullif(btrim(p_member_note), '');
begin
  if p_user_id is null or p_order_id is null or p_expected_version is null then
    return public.participation_result('INVALID_INPUT', '입금 확인 요청 정보가 비어 있습니다.');
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    return public.participation_result('INVALID_INPUT', '메모는 200자까지 쓸 수 있습니다.');
  end if;
  if not exists (select 1 from public.orders o where o.id = p_order_id and o.user_id = p_user_id) then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  -- 넘길 점 1: 만료 시각이 지났으면 먼저 정리(캠페인 잠금 아래).
  perform public.participation_expire_campaign(v_order.campaign_id);
  select * into v_order from public.orders o where o.id = p_order_id;

  if v_order.payment_status = 'reported' and v_order.order_status = 'active' then
    return public.participation_result(null, '이미 입금 확인을 요청했습니다.', v_order, true);
  end if;
  if v_order.order_status = 'expired' then
    return public.participation_result('INVALID_TRANSITION', '입금 기다리는 시간이 지나 신청이 풀렸습니다. 다시 신청해 주세요.', v_order);
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  if v_order.order_status <> 'active' or v_order.payment_status <> 'unpaid' then
    return public.participation_result('INVALID_TRANSITION', '입금 확인을 요청할 수 있는 주문이 아닙니다.', v_order);
  end if;

  update public.orders o set payment_status = 'reported' where o.id = p_order_id returning * into v_order;
  insert into public.payment_records (order_id, expected_krw, status, member_note)
  values (p_order_id, v_order.total_krw, 'reported', v_note);
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_user_id, 'member', 'payment.report', 'order', p_order_id::text, jsonb_build_object('expected_krw', v_order.total_krw));
  return public.participation_result(null, '입금 확인을 요청했습니다. 관리자가 확인하면 알려 드립니다.', v_order);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. 관리자 입금 확인. 금액이 같으면 verified, 다르면 mismatch. 닫힌 주문의 늦은 돈은 mismatch만.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_verify_payment(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_received_krw bigint,
  p_reconciliation_ref text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_ref text := nullif(btrim(p_reconciliation_ref), '');
  v_status text;
  v_total_received bigint;
  v_campaign public.campaigns%rowtype;
  v_verified_qty bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or p_received_krw is null or p_received_krw < 0
     or p_received_krw > 100000000 then
    return public.participation_result('INVALID_AMOUNT', '받은 금액은 0원 이상 1억 원 이하의 정수여야 합니다.');
  end if;
  if v_ref is not null and char_length(v_ref) > 100 then
    return public.participation_result('INVALID_INPUT', '대사 참조는 100자까지 쓸 수 있습니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  -- version은 정리 전에 대조한다(관리자가 본 화면 기준). 정리 때문에 version이 올라도 결과가 갈리지 않게.
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  -- R2 나: 신청·확인 요청과 같이 캠페인 잠금 아래 만료분을 먼저 정리한다. 만료 시각이 지난 주문의 돈은 늦은 돈(mismatch).
  perform public.participation_expire_campaign(v_order.campaign_id);
  select * into v_order from public.orders o where o.id = p_order_id;
  if v_order.payment_status = 'verified' then
    return public.participation_result('INVALID_TRANSITION', '이미 입금 확인된 주문입니다.', v_order);
  end if;
  if v_order.refund_status <> 'none' then
    return public.participation_result('INVALID_TRANSITION', '환불 절차가 시작된 주문입니다. 입금은 환불을 시작하기 전에 모두 기록해 주세요.', v_order);
  end if;

  -- R2 가: 이번 입금 한 건을 기록하고, 받은 돈 = 지금까지 기록한 입금 합계.
  v_total_received := public.participation_received_krw(p_order_id) + p_received_krw;
  if v_order.order_status in ('active', 'cancellation_requested') and v_total_received = v_order.total_krw then
    v_status := 'verified';
  else
    -- 합계가 주문 금액과 다르거나, 닫힌 주문(취소·만료)에 늦게 온 돈(M05)
    v_status := 'mismatch';
  end if;

  -- R2 사: 회원 확인 요청 때 만든 기록이 열려 있으면 그 기록을 이번 입금 기록으로 닫는다(reported가 남지 않게).
  update public.payment_records pr
  set received_krw = p_received_krw, status = v_status, reconciliation_ref = v_ref, verified_by = p_actor_id, verified_at = now()
  where pr.id = (select x.id from public.payment_records x where x.order_id = p_order_id and x.status = 'reported'
                 order by x.created_at desc, x.id desc limit 1);
  if not found then
    insert into public.payment_records (order_id, expected_krw, received_krw, status, reconciliation_ref, verified_by, verified_at)
    values (p_order_id, v_order.total_krw, p_received_krw, v_status, v_ref, p_actor_id, now());
  end if;
  update public.orders o set payment_status = v_status where o.id = p_order_id returning * into v_order;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'payment.' || v_status, 'order', p_order_id::text,
          jsonb_build_object('expected_krw', v_order.total_krw, 'received_krw', p_received_krw,
                             'received_total_krw', v_total_received, 'order_status', v_order.order_status));

  -- 목표 첫 달성(입금 확인 수량 기준) 한 번 기록
  if v_status = 'verified' then
    select * into v_campaign from public.campaigns c where c.id = v_order.campaign_id;
    if v_campaign.goal_first_reached_at is null and v_campaign.goal_basis = 'verified' and v_campaign.min_goal_qty is not null then
      select coalesce(sum(o.quantity), 0) into v_verified_qty from public.orders o
      where o.campaign_id = v_order.campaign_id and o.payment_status = 'verified'
        and o.order_status in ('active', 'cancellation_requested', 'completed');
      if v_verified_qty >= v_campaign.min_goal_qty then
        update public.campaigns c set goal_first_reached_at = now() where c.id = v_order.campaign_id;
        insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
        values (p_actor_id, 'admin', 'campaign.goal_reached', 'campaign', v_order.campaign_id::text,
                jsonb_build_object('verified_qty', v_verified_qty, 'min_goal_qty', v_campaign.min_goal_qty));
      end if;
    end if;
  end if;

  return public.participation_result(null,
    case when v_status = 'verified' then '입금을 확인했습니다.' else '금액이 달라 대사가 필요한 입금으로 기록했습니다.' end,
    v_order, false, jsonb_build_object('payment_record_status', v_status, 'received_total_krw', v_total_received));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 관리자 "입금 내역 없음"(확인 요청 반려). 넘길 점 3의 되돌리기 규칙.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_reject_report(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '반려 사유(1~500자)가 필요합니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  if v_order.payment_status <> 'reported' then
    return public.participation_result('INVALID_TRANSITION', '입금 확인 요청 상태가 아닙니다.', v_order);
  end if;

  update public.payment_records pr set status = 'rejected'
  where pr.order_id = p_order_id and pr.status = 'reported';

  if v_order.order_status = 'cancellation_requested' then
    -- 회원이 이미 취소를 원했고 받은 돈이 없다: 되돌리지 않고 바로 취소(재고 복원 1회).
    update public.orders o
    set payment_status = 'unpaid', order_status = 'cancelled', inventory_released_at = now()
    where o.id = p_order_id
    returning * into v_order;
  else
    update public.orders o set payment_status = 'unpaid' where o.id = p_order_id returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'payment.report_rejected', 'order', p_order_id::text, v_reason,
          jsonb_build_object('order_status', v_order.order_status));
  return public.participation_result(null,
    case when v_order.order_status = 'cancelled' then '입금 내역이 없어 취소 요청대로 취소했습니다.'
         else '입금 내역이 없어 확인 요청을 반려했습니다.' end, v_order);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 관리자 취소(취소 요청 승인 포함). 받은 돈이 있으면 전액 환불 접수.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_cancel_order(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 1000 then
    return public.participation_result('INVALID_INPUT', '취소 사유(1~1000자)가 필요합니다.');
  end if;
  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  return public.participation_admin_cancel_core(p_actor_id, v_order, v_reason, 'order.admin_cancel');
end;
$$;

-- ---------------------------------------------------------------------
-- 5. 환불 단계: start(requested → processing) / complete(processing → completed, 지급 참조 필수) / reject.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_refund_step(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_step text,
  p_payout_ref text default null,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_refund public.refunds%rowtype;
  v_payout text := nullif(btrim(p_payout_ref), '');
  v_note text := nullif(btrim(p_note), '');
  v_received bigint;
  v_done bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or p_step is null or p_step not in ('start', 'complete', 'reject') then
    return public.participation_result('INVALID_INPUT', '환불 단계가 올바르지 않습니다.');
  end if;
  if (v_payout is not null and char_length(v_payout) > 100) or (v_note is not null and char_length(v_note) > 1000) then
    return public.participation_result('INVALID_INPUT', '지급 참조는 100자, 메모는 1000자까지 쓸 수 있습니다.');
  end if;
  if p_step = 'complete' and v_payout is null then
    return public.participation_result('INVALID_INPUT', '환불 완료에는 지급 참조가 필요합니다.');
  end if;
  if p_step = 'reject' and v_note is null then
    return public.participation_result('INVALID_INPUT', '환불 반려에는 사유가 필요합니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  select * into v_refund from public.refunds r
  where r.order_id = p_order_id and r.status in ('requested', 'processing')
  for update;
  if not found then
    return public.participation_result('INVALID_TRANSITION', '진행 중인 환불이 없습니다.', v_order);
  end if;

  if p_step = 'start' then
    if v_refund.status <> 'requested' then
      return public.participation_result('INVALID_TRANSITION', '접수된 환불만 처리를 시작할 수 있습니다.', v_order);
    end if;
    update public.refunds r set status = 'processing' where r.id = v_refund.id;
    update public.orders o set refund_status = 'processing' where o.id = p_order_id returning * into v_order;
  elsif p_step = 'complete' then
    if v_refund.status <> 'processing' then
      return public.participation_result('INVALID_TRANSITION', '처리 중인 환불만 완료할 수 있습니다.', v_order);
    end if;
    v_received := public.participation_received_krw(p_order_id);
    select coalesce(sum(r.amount_krw), 0) into v_done from public.refunds r where r.order_id = p_order_id and r.status = 'completed';
    if v_done + v_refund.amount_krw > v_received then
      return public.participation_result('INVALID_AMOUNT', '누적 환불액이 받은 돈을 넘습니다.', v_order);
    end if;
    update public.refunds r
    set status = 'completed', payout_ref = v_payout, processed_by = p_actor_id, processed_at = now(),
        internal_note = coalesce(v_note, r.internal_note)
    where r.id = v_refund.id;
    update public.orders o set refund_status = 'completed' where o.id = p_order_id returning * into v_order;
  else
    update public.refunds r
    set status = 'rejected', processed_by = p_actor_id, processed_at = now(), internal_note = v_note
    where r.id = v_refund.id;
    update public.orders o set refund_status = 'rejected' where o.id = p_order_id returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'refund.' || p_step, 'order', p_order_id::text, v_note,
          jsonb_build_object('refund_id', v_refund.id, 'amount_krw', v_refund.amount_krw));
  return public.participation_result(null,
    case p_step when 'start' then '환불 처리를 시작했습니다.' when 'complete' then '환불을 완료했습니다.' else '환불을 반려했습니다.' end,
    v_order, false, jsonb_build_object('refund_id', v_refund.id, 'amount_krw', v_refund.amount_krw));
end;
$$;

-- ---------------------------------------------------------------------
-- 6. 목표 미달 전액 환불(결정 8). 모집이 끝났고 입금 확인 수량 < 목표일 때만.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_close_shortfall(
  p_actor_id uuid,
  p_campaign_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns%rowtype;
  v_policy public.participation_policy%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
  v_verified bigint;
  r public.orders%rowtype;
  v_res jsonb;
  v_cancelled integer := 0;
  v_refunds integer := 0;
  v_requested integer := 0;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_campaign_id is null or v_reason is null or char_length(v_reason) > 1000 then
    return public.participation_result('INVALID_INPUT', '사유(1~1000자)가 필요합니다.');
  end if;
  select * into v_policy from public.participation_policy pp where pp.id;
  if v_policy.shortfall_action is distinct from 'refund_all' then
    return public.participation_result('POLICY_PENDING', '목표 미달 처리 정책이 전액 환불로 정해져 있지 않습니다.');
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    return public.participation_result('NOT_OPEN', '캠페인을 찾을 수 없습니다.');
  end if;
  if v_campaign.min_goal_qty is null or v_campaign.goal_basis is distinct from 'verified' then
    return public.participation_result('POLICY_PENDING', '목표 수량이나 목표 기준(입금 확인)이 정해지지 않았습니다.');
  end if;
  if v_campaign.recruitment_status not in ('closed', 'cancelled')
     and (v_campaign.closes_at is null or now() < v_campaign.closes_at) then
    return public.participation_result('CONFLICT', '모집이 아직 끝나지 않았습니다.');
  end if;

  select coalesce(sum(o.quantity), 0) into v_verified from public.orders o
  where o.campaign_id = p_campaign_id and o.payment_status = 'verified'
    and o.order_status in ('active', 'cancellation_requested', 'completed');
  if v_verified >= v_campaign.min_goal_qty and v_campaign.recruitment_status <> 'cancelled' then
    return public.participation_result('CONFLICT', '목표를 달성한 캠페인입니다.', null, false,
      jsonb_build_object('verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  -- R2 다: 확인 요청(reported)이 남아 있으면 멈춘다. 그 돈이 확인되면 목표를 채울 수도 있어서다.
  select count(*) into v_requested from public.orders o
  where o.campaign_id = p_campaign_id and o.payment_status = 'reported' and o.order_status in ('active', 'cancellation_requested');
  if v_requested > 0 then
    return public.participation_result('CONFLICT',
      '입금 확인 요청이 남아 있습니다. 먼저 입금을 확인하거나 내역 없음으로 처리한 뒤 다시 실행해 주세요.', null, false,
      jsonb_build_object('awaiting_payment_check', v_requested, 'verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  if v_campaign.recruitment_status <> 'cancelled' then
    update public.campaigns c set recruitment_status = 'cancelled' where c.id = p_campaign_id;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
    values (p_actor_id, 'admin', 'campaign.shortfall_cancel', 'campaign', p_campaign_id::text, v_reason,
            jsonb_build_object('verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  -- 주문 잠금(캠페인 다음), id 순서
  for r in
    select * from public.orders o
    where o.campaign_id = p_campaign_id and o.order_status in ('active', 'cancellation_requested')
    order by o.id
    for update
  loop
    -- 위에서 확인 요청이 없음을 확인했으므로 미입금·입금 확인·대사 중 주문만 남는다.
    v_res := public.participation_admin_cancel_core(p_actor_id, r, v_reason, 'order.shortfall_cancel');
    if (v_res ->> 'ok')::boolean then
      v_cancelled := v_cancelled + 1;
      if r.payment_status in ('verified', 'mismatch') then
        v_refunds := v_refunds + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'code', null, 'message', '목표 미달로 모집을 취소하고 환불을 접수했습니다.',
    'replay', false, 'order', null,
    'detail', jsonb_build_object('cancelled', v_cancelled, 'refunds_requested', v_refunds,
                                 'verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. 관리자 입금·환불 화면 목록. 회원 메일·연락처는 담지 않는다(표시 이름만).
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_list_orders(p_actor_id uuid, p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object('orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'user_id', o.user_id, 'display_name', p.display_name,
        'quantity', o.quantity, 'total_krw', o.total_krw,
        'order_status', o.order_status, 'payment_status', o.payment_status,
        'fulfillment_status', o.fulfillment_status, 'refund_status', o.refund_status,
        'expires_at', o.expires_at, 'version', o.version, 'created_at', o.created_at,
        'received_krw', public.participation_received_krw(o.id),
        'member_note', (select pr.member_note from public.payment_records pr
                         where pr.order_id = o.id and pr.member_note is not null order by pr.created_at desc, pr.id desc limit 1),
        'refund', (select jsonb_build_object('id', rf.id, 'amount_krw', rf.amount_krw, 'status', rf.status)
                   from public.refunds rf where rf.order_id = o.id order by rf.created_at desc, rf.id desc limit 1)
      ) order by o.created_at, o.id)
      from public.orders o
      left join public.profiles p on p.id = o.user_id
      where o.campaign_id = p_campaign_id
    ), '[]'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------------
-- 8. 권한
-- ---------------------------------------------------------------------
revoke all on function public.payment_records_guard() from public, anon, authenticated, service_role;
revoke all on function public.refunds_guard() from public, anon, authenticated, service_role;
revoke all on function public.participation_actor_is_admin(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_received_krw(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_cancel_core(uuid, public.orders, text, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_lock_order(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_report_payment(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_verify_payment(uuid, uuid, integer, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_reject_report(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_cancel_order(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_refund_step(uuid, uuid, integer, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_close_shortfall(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_list_orders(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.participation_report_payment(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_verify_payment(uuid, uuid, integer, bigint, text) to service_role;
grant execute on function public.participation_admin_reject_report(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_cancel_order(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_refund_step(uuid, uuid, integer, text, text, text) to service_role;
grant execute on function public.participation_admin_close_shortfall(uuid, uuid, text) to service_role;
grant execute on function public.participation_admin_list_orders(uuid, uuid) to service_role;

-- 넘길 점 2: 주문·입금·환불 쓰기는 함수만(잠금·멱등·재고·금액 규칙 우회 금지). 읽기는 유지.
revoke insert, update, delete, truncate on table public.orders, public.payment_records, public.refunds from service_role;
