-- F04 R5 되돌리기. BE-F04-R5, 2026-12-09 Claude-backend
-- 한 트랜잭션. 끝나면 PRECHECK state = before, 함수·트리거·색인·함수 본문이 적용 전과 같아진다.
-- 멈춤(아무것도 안 바꿈)
--   1. 적용된 상태가 아님(새 함수 2개·금액 트리거·새 색인·새 본문이 모두 있지 않음)
--   2. 진행 중·완료 환불이 둘 이상인 주문이 있음(반려 취소·늦은 돈으로 생긴 상태. 옛 색인을 만들 수 없음) → 먼저 주인님 결정
-- 되돌리지 않는 것: 입금·환불·감사 기록(지우지 않는다). orders_guard_update는 옛 본문의 LF판으로 돌아간다(운영이 CRLF였어도 내용은 같음).
begin;

do $ops_rollback_guard$
declare
  v_fn bigint;
  v_md5 text;
  v_multi bigint;
begin
  select count(*) into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment', 'refunds_amount_guard');
  select md5(p.prosrc) into v_md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'orders_guard_update';
  if v_fn <> 3 or to_regclass('public.refunds_one_active_per_order') is null or to_regclass('public.refunds_one_open_per_order') is not null
     or not exists (select 1 from pg_trigger where tgname = 'refunds_amount_guard' and tgrelid = 'public.refunds'::regclass)
     or v_md5 is null or v_md5 not in ('fbd75411b329517cc72988805bdb40b3', '9b4263c68956590f329be5f6a68fa163') then
    raise exception 'R5 ROLLBACK 멈춤: 적용된 상태가 아닙니다(함수 %/3, 본문 %). PRECHECK 결과를 알리세요.', v_fn, coalesce(v_md5, 'null')
      using errcode = 'check_violation';
  end if;
  select count(*) into v_multi from (
    select r.order_id from public.refunds r where r.status in ('requested', 'processing', 'completed')
    group by r.order_id having count(*) > 1
  ) m;
  if v_multi > 0 then
    raise exception 'R5 ROLLBACK 멈춤: 진행 중·완료 환불이 둘 이상인 주문이 %개 있습니다(옛 색인을 만들 수 없음). 먼저 주인님 결정이 필요합니다.', v_multi
      using errcode = 'check_violation';
  end if;
end;
$ops_rollback_guard$;

drop trigger refunds_amount_guard on public.refunds;
drop function public.refunds_amount_guard();
drop function public.participation_admin_reopen_refund(uuid, uuid, integer, text);
drop function public.participation_admin_record_late_payment(uuid, uuid, integer, bigint, text, text);
drop index public.refunds_one_active_per_order;
create unique index refunds_one_open_per_order on public.refunds (order_id)
  where status in ('requested', 'processing', 'completed');

-- 옛 본문(20261116000000_initial_foundation.sql에서 바이트 그대로)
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
  if old.refund_status in ('completed', 'rejected') and new.refund_status <> old.refund_status then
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

commit;

-- 확인(한 줄): left_functions 0, old_index true, guard_md5 37a723b2a994719d905a0a3e5e30d409. 이어서 PRECHECK state = before.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment', 'refunds_amount_guard')) as left_functions,
  to_regclass('public.refunds_one_open_per_order') is not null as old_index,
  (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'orders_guard_update') as guard_md5;
