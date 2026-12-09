-- F04 R5 반려 환불 다시 접수·늦게 온 돈 운영 적용(주인님 운영 DB 적용 승인 뒤에만). BE-F04-R5, 2026-12-09 Claude-backend
-- 순서: PRECHECK.sql(ok_to_apply = true) → 이 파일 → PRECHECK.sql(applied_ok = true).
-- 한 트랜잭션. 아래 migration을 바이트 그대로 붙였다(자체 멈춤 조건: orders_guard_update 운영 본문 지문, 옛 색인, 진행 중 환불 중복).
-- 이 파일은 손으로 고치지 않는다. 실거래 스위치(TRANSACTIONS_ENABLED 상수 false)는 그대로.
-- 포함: 20261209170000_participation_refund_reopen_late_money.sql  sha256 68e27e8bd6800ad72845d056b7e60ffc8285dfdefe9f196dee7544e2a9eb0c8c

begin;

do $ops_guard$
declare
  v_new bigint;
begin
  select count(*) into v_new from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment', 'refunds_amount_guard');
  if v_new <> 0 or to_regclass('public.refunds_one_active_per_order') is not null then
    raise exception 'R5 APPLY 멈춤: 이미 있는 새 객체가 있습니다(적용됐거나 일부만). PRECHECK 결과를 알리세요.' using errcode = 'check_violation';
  end if;
  if to_regclass('public.notification_outbox') is null or to_regclass('public.refunds_one_open_per_order') is null then
    raise exception 'R5 APPLY 멈춤: F03~F05가 적용된 DB가 아닙니다.' using errcode = 'check_violation';
  end if;
end;
$ops_guard$;

-- >>>>> 20261209170000_participation_refund_reopen_late_money.sql 시작
-- =====================================================================
-- F04 R5 반려 환불 다시 접수(마) · 환불 끝난 주문에 늦게 온 돈(바) (BE-F04-R5)
-- 2026-12-09 · Claude-backend · 배정 msg_20a3174e3324(Claude-master)
-- 결정: handoff/workspace/.ai/decisions/DEC-002-003-PAYMENT-POLICY-20261209.md 9·10항(주인님 "둘 다 가", 가안)
--   9. 관리자만 "반려 취소" 가능, 사유 필수, 기록 남김. 반려한 환불은 그대로 두고 새 환불을 한 번 더 접수.
--  10. 끝난 주문에도 "늦게 온 돈"으로 입금 기록 가능, 그 돈만큼 새 환불 접수. 돌려준 돈 합계 <= 받은 돈 검사는 그대로.
-- 기준: main 6ca627f(트리 179c9352). F03~F05(20261209130000~160000)는 운영 DB에 적용됨 → 그 파일은 고치지 않고 이 파일로 바꾼다.
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인(supabase/operations/participation-refund-reopen/). 실거래 스위치 꺼짐 그대로.
--
-- 바꾸는 것
--   1. orders_guard_update(기초 migration 20261116000000, 운영에 있음)의 환불 끝 상태 규칙 한 곳:
--      refund_status completed·rejected → requested 만 허용하고, 그때 그 주문에 접수(requested) 환불 기록이 실제로 있어야 한다.
--      그 밖의 끝 상태 규칙(주문 끝 상태, 입금 verified, 배송 끝, 늦은 돈 mismatch, 스냅샷, 재고 복원 1회)은 한 글자도 바꾸지 않는다.
--      바꾸기 전 운영 본문 지문을 대조한다(LF 37a723b2…, CRLF c099a410…). 다르면 아무것도 바꾸지 않고 멈춘다.
--   2. refunds 부분 유일 색인: 주문당 "진행 중·완료" 하나 → "진행 중(requested·processing)" 하나.
--      완료 환불이 여러 개일 수 있게 되므로, 대신 새 트리거 refunds_amount_guard가 넣을 때마다
--      (진행 중 + 완료 + 이번) 환불 합계 <= 받은 돈(입금 기록 verified·mismatch 합계)을 확인한다(소유자 SQL도 막음).
--      새 환불 기록은 requested로만 시작한다(완료·처리 중으로 바로 넣는 우회 막기).
--   3. 관리자 함수 2개(service_role 전용 SECURITY DEFINER, 결과는 F03·F04와 같은 jsonb 모양)
--      participation_admin_reopen_refund(p_actor_id, p_order_id, p_expected_version, p_reason)
--        반려된 환불 기록이 있고 진행 중 환불이 없는 주문(refund_status rejected, 또는 반려 뒤 늦은 돈 환불이 끝나 completed)에
--        새 환불 접수. 금액 = 받은 돈 − 완료 환불(= 아직 돌려주지 않은 돈 전부), 0 이하면 CONFLICT. 반려 기록은 그대로.
--      participation_admin_record_late_payment(p_actor_id, p_order_id, p_expected_version, p_received_krw, p_reconciliation_ref, p_reason)
--        환불이 끝난(completed·rejected) 닫힌 주문(cancelled·expired)에 늦게 온 돈을 mismatch 입금으로 기록하고,
--        그 금액만큼 새 환불 접수. 진행 중 환불이 있으면 받지 않는다(금액이 어긋나지 않게).
--   감사 기록: refund.reopen, payment.late_after_refund(사유·금액·이전 환불 번호). 알림은 F05 트리거가 member.refund_requested로 쌓는다.
--
-- 되돌리기: 두 함수와 refunds_amount_guard를 지우고, 색인을 옛 정의로, orders_guard_update를 옛 본문(LF)으로.
--   주문당 진행 중·완료 환불이 둘 이상이면 옛 색인을 만들 수 없으므로 멈춘다(operations ROLLBACK.sql).
-- =====================================================================

-- 0. 멈춤 조건(바꾸기 전 대조)
do $$
declare
  v_md5 text;
  v_dup bigint;
begin
  select md5(p.prosrc) into v_md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'orders_guard_update';
  if v_md5 is null or v_md5 not in ('37a723b2a994719d905a0a3e5e30d409', 'c099a41025b008dac2b3409a07a54a27') then
    raise exception 'R5 멈춤: orders_guard_update 본문이 예상과 다릅니다(md5 %).', coalesce(v_md5, 'null') using errcode = 'check_violation';
  end if;
  if to_regclass('public.refunds_one_open_per_order') is null then
    raise exception 'R5 멈춤: refunds_one_open_per_order 색인이 없습니다(F04 미적용?).' using errcode = 'no_data_found';
  end if;
  select count(*) into v_dup from (
    select r.order_id from public.refunds r where r.status in ('requested', 'processing') group by r.order_id having count(*) > 1
  ) d;
  if v_dup > 0 then
    raise exception 'R5 멈춤: 진행 중 환불이 둘 이상인 주문이 %개 있습니다.', v_dup using errcode = 'check_violation';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. 주문 보호 트리거: 환불 끝 상태에서 "새 접수"만 허용(접수 환불 기록이 있을 때)
-- ---------------------------------------------------------------------
create or replace function public.orders_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.order_status in ('cancelled', 'expired', 'completed') and new.order_status <> old.order_status then
    raise exception 'order_status % is terminal', old.order_status using errcode = 'check_violation';
  end if;
  if old.payment_status = 'verified' and new.payment_status <> old.payment_status then
    raise exception 'payment_status verified is terminal' using errcode = 'check_violation';
  end if;
  if old.fulfillment_status in ('delivered', 'released') and new.fulfillment_status <> old.fulfillment_status then
    raise exception 'fulfillment_status % is terminal', old.fulfillment_status using errcode = 'check_violation';
  end if;
  -- R5(DEC 9·10): 끝난 환불(completed·rejected) 뒤에는 새 환불 접수(requested)만, 그 주문에 접수 환불 기록이 있을 때만.
  if old.refund_status in ('completed', 'rejected') and new.refund_status <> old.refund_status
     and not (new.refund_status = 'requested'
              and exists (select 1 from public.refunds r where r.order_id = new.id and r.status = 'requested')) then
    raise exception 'refund_status % is terminal', old.refund_status using errcode = 'check_violation';
  end if;
  -- 취소·만료 뒤 늦은 입금은 mismatch로만 기록(자동 verified 금지, M05).
  if new.order_status in ('cancelled', 'expired') and old.order_status = new.order_status
     and new.payment_status = 'verified' and old.payment_status <> 'verified' then
    raise exception 'late payment on closed order must be recorded as mismatch' using errcode = 'check_violation';
  end if;
  if row(new.campaign_id, new.user_id, new.book_format, new.quantity, new.unit_price_krw, new.subtotal_krw,
         new.shipping_fee_krw, new.discount_krw, new.total_krw, new.idempotency_key, new.created_at)
     is distinct from
     row(old.campaign_id, old.user_id, old.book_format, old.quantity, old.unit_price_krw, old.subtotal_krw,
         old.shipping_fee_krw, old.discount_krw, old.total_krw, old.idempotency_key, old.created_at) then
    raise exception 'order snapshot columns are immutable' using errcode = 'check_violation';
  end if;
  if old.inventory_released_at is not null and new.inventory_released_at is distinct from old.inventory_released_at then
    raise exception 'inventory already released' using errcode = 'check_violation';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. 환불: 진행 중은 주문당 하나, 넣을 때 합계 <= 받은 돈, 시작은 requested만
-- ---------------------------------------------------------------------
drop index public.refunds_one_open_per_order;
create unique index refunds_one_active_per_order on public.refunds (order_id)
  where status in ('requested', 'processing');

create or replace function public.refunds_amount_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_used bigint;
  v_received bigint;
begin
  if new.status is distinct from 'requested' then
    raise exception 'new refunds must start as requested' using errcode = 'check_violation';
  end if;
  select coalesce(sum(r.amount_krw), 0) into v_used from public.refunds r
  where r.order_id = new.order_id and r.status in ('requested', 'processing', 'completed');
  select coalesce(sum(pr.received_krw), 0) into v_received from public.payment_records pr
  where pr.order_id = new.order_id and pr.status in ('verified', 'mismatch') and pr.received_krw is not null;
  if new.amount_krw is null or v_used + new.amount_krw > v_received then
    raise exception 'refund total exceeds received money (used %, new %, received %)', v_used, new.amount_krw, v_received
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger refunds_amount_guard before insert on public.refunds
  for each row execute function public.refunds_amount_guard();

-- ---------------------------------------------------------------------
-- 3-1. 관리자 "반려 취소"(마): 반려된 환불은 두고 새 환불 접수
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_reopen_refund(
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
  v_received bigint;
  v_done bigint;
  v_amount bigint;
  v_prev uuid;
  v_new uuid;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 1000 then
    return public.participation_result('INVALID_INPUT', '반려 취소 사유(1~1000자)가 필요합니다.');
  end if;
  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  -- 진행 중 환불이 없고(끝난 상태) 반려된 환불 기록이 있어야 한다. 반려 뒤 늦은 돈 환불이 먼저 완료된 경우(completed)도
  -- 반려분은 아직 돌려주지 않았으므로 다시 접수할 수 있다.
  if v_order.refund_status not in ('rejected', 'completed')
     or not exists (select 1 from public.refunds r where r.order_id = p_order_id and r.status = 'rejected') then
    return public.participation_result('INVALID_TRANSITION', '반려된 환불이 있는 주문만 다시 접수할 수 있습니다.', v_order);
  end if;

  v_received := public.participation_received_krw(p_order_id);
  select coalesce(sum(r.amount_krw), 0) into v_done from public.refunds r where r.order_id = p_order_id and r.status = 'completed';
  v_amount := v_received - v_done;
  if v_amount <= 0 then
    return public.participation_result('CONFLICT', '돌려줄 돈이 남아 있지 않습니다.', v_order);
  end if;
  select r.id into v_prev from public.refunds r where r.order_id = p_order_id and r.status = 'rejected'
  order by r.created_at desc, r.id desc limit 1;

  insert into public.refunds (order_id, amount_krw, status, internal_note)
  values (p_order_id, v_amount, 'requested', v_reason) returning id into v_new;
  update public.orders o set refund_status = 'requested' where o.id = p_order_id returning * into v_order;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'refund.reopen', 'order', p_order_id::text, v_reason,
          jsonb_build_object('refund_id', v_new, 'rejected_refund_id', v_prev, 'amount_krw', v_amount,
                             'received_total_krw', v_received, 'refunded_krw', v_done));
  return public.participation_result(null, '반려를 취소하고 환불을 다시 접수했습니다.', v_order, false,
    jsonb_build_object('refund_id', v_new, 'rejected_refund_id', v_prev, 'amount_krw', v_amount));
end;
$$;

-- ---------------------------------------------------------------------
-- 3-2. 관리자 "늦게 온 돈"(바): 환불 끝난 닫힌 주문에 입금 기록 + 그 돈만큼 새 환불 접수
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_record_late_payment(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_received_krw bigint,
  p_reconciliation_ref text default null,
  p_reason text default null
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
  v_reason text := nullif(btrim(p_reason), '');
  v_payment uuid;
  v_new uuid;
  v_prev uuid;
  v_prev_status text;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_received_krw is null or p_received_krw <= 0 or p_received_krw > 100000000 then
    return public.participation_result('INVALID_AMOUNT', '늦게 온 금액은 1원 이상 1억 원 이하의 정수여야 합니다.');
  end if;
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 1000
     or (v_ref is not null and char_length(v_ref) > 100) then
    return public.participation_result('INVALID_INPUT', '사유(1~1000자)가 필요하고, 대사 참조는 100자까지 쓸 수 있습니다.');
  end if;
  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  if v_order.order_status not in ('cancelled', 'expired') or v_order.refund_status not in ('completed', 'rejected') then
    return public.participation_result('INVALID_TRANSITION',
      '환불이 끝난 닫힌 주문에만 늦게 온 돈을 기록합니다. 그 밖의 주문은 입금 확인으로 기록해 주세요.', v_order);
  end if;
  select r.id, r.status into v_prev, v_prev_status from public.refunds r
  where r.order_id = p_order_id order by r.created_at desc, r.id desc limit 1;

  insert into public.payment_records (order_id, expected_krw, received_krw, status, reconciliation_ref, verified_by, verified_at)
  values (p_order_id, v_order.total_krw, p_received_krw, 'mismatch', v_ref, p_actor_id, now()) returning id into v_payment;
  insert into public.refunds (order_id, amount_krw, status, internal_note)
  values (p_order_id, p_received_krw, 'requested', v_reason) returning id into v_new;
  update public.orders o set refund_status = 'requested' where o.id = p_order_id returning * into v_order;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'payment.late_after_refund', 'order', p_order_id::text, v_reason,
          jsonb_build_object('payment_record_id', v_payment, 'received_krw', p_received_krw, 'refund_id', v_new,
                             'previous_refund_id', v_prev, 'previous_refund_status', v_prev_status,
                             'received_total_krw', public.participation_received_krw(p_order_id)));
  return public.participation_result(null, '늦게 온 돈을 기록하고 그 금액의 환불을 접수했습니다.', v_order, false,
    jsonb_build_object('payment_record_id', v_payment, 'refund_id', v_new, 'amount_krw', p_received_krw));
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 권한: 새 함수는 service_role만, 트리거 함수는 아무도 직접 못 부름
-- ---------------------------------------------------------------------
revoke all on function public.refunds_amount_guard() from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_reopen_refund(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_record_late_payment(uuid, uuid, integer, bigint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.participation_admin_reopen_refund(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_record_late_payment(uuid, uuid, integer, bigint, text, text) to service_role;
-- <<<<< 20261209170000_participation_refund_reopen_late_money.sql 끝

commit;
