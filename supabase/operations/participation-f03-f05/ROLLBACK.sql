-- F03~F05 되돌리기(역순: F05 → R4 → F04 → R3 → F03). BE-F03-F05 운영 준비물, 2026-12-09 Claude-backend
-- 한 트랜잭션(begin … commit): 멈춤 조건에 걸리거나 어느 문장이 실패하면 아무것도 바뀌지 않는다.
-- 끝나면 PRECHECK.sql의 state가 before로 돌아오고, 표·함수·트리거·제약·기본값·권한이 적용 전과 같아진다.
--
-- 멈춤(아무것도 지우지 않음)
--   1. 다섯 migration의 새 객체가 모두 있지 않음(적용 안 됐거나 일부만 있음) → PRECHECK 결과를 알리기
--   2. 주문·입금·환불 기록이 하나라도 있음(돈 기록은 지우지 않는다) → 먼저 주인님 결정
--   3. 주문에 딸린 알림(대기열·실패 기록에 order_id가 있는 줄)이 있음 → 위 2와 같은 이유
--   캠페인에만 딸린 알림(모집 취소 등, 발송기가 없어 보낸 적 없음)은 표와 함께 지운다. 지운 개수를 NOTICE로 알린다.
--
-- 되돌리지 않는 것
--   * R3가 빈 정책 열을 채운 기존 캠페인 값(goal_basis verified, reservation_ttl 72시간, per_user_limit 5, 입금 기한 = 마감).
--     옛 제약에서도 맞는 값이라 그대로 둔다. 되돌려야 하면 적용 전 PRECHECK의 fill_snapshot으로 따로 한다.
--   * audit_events 줄(감사 기록은 지우지 않는다).
begin;

do $ops_rollback_guard$
declare
  v_tables bigint;
  v_functions bigint;
  v_triggers bigint;
  v_money bigint;
  v_order_notes bigint;
  v_campaign_notes bigint;
begin
  select count(*) into v_tables from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname in ('participation_policy', 'notification_outbox', 'notification_failures');
  select count(*) into v_functions from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in (
    'participation_result', 'participation_apply_replay', 'participation_expire_campaign', 'participation_apply',
    'participation_cancel', 'participation_expire_due', 'participation_campaign_summary',
    'campaigns_payment_deadline_follow',
    'payment_records_guard', 'refunds_guard', 'participation_actor_is_admin', 'participation_received_krw',
    'participation_admin_cancel_core', 'participation_lock_order', 'participation_admin_close_shortfall',
    'participation_report_payment', 'participation_admin_verify_payment', 'participation_admin_reject_report',
    'participation_admin_cancel_order', 'participation_admin_refund_step', 'participation_admin_list_orders',
    'participation_no_truncate', 'notification_outbox_guard', 'notification_failures_guard', 'notification_record_failure',
    'notification_enqueue', 'orders_notify', 'campaigns_notify', 'notification_outbox_admin_list',
    'notification_outbox_admin_cancel');
  select count(*) into v_triggers from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and not t.tgisinternal and c.relname || '.' || t.tgname in (
    'participation_policy.participation_policy_updated_at', 'campaigns.campaigns_payment_deadline_follow',
    'payment_records.payment_records_guard', 'refunds.refunds_guard',
    'orders.orders_no_truncate', 'payment_records.payment_records_no_truncate', 'refunds.refunds_no_truncate',
    'notification_outbox.notification_outbox_guard', 'notification_outbox.notification_outbox_no_truncate',
    'notification_failures.notification_failures_guard', 'notification_failures.notification_failures_no_truncate',
    'orders.orders_notify', 'campaigns.campaigns_notify');
  if v_tables <> 3 or v_functions <> 30 or v_triggers <> 13
     or to_regclass('public.refunds_one_open_per_order') is null
     or not exists (select 1 from pg_constraint where conrelid = 'public.campaigns'::regclass and conname = 'campaigns_payment_deadline_window') then
    raise exception 'F03-F05 ROLLBACK 멈춤: 적용된 상태가 아닙니다(표 %/3, 함수 %/30, 트리거 %/13). PRECHECK 결과를 알리세요.',
      v_tables, v_functions, v_triggers using errcode = 'check_violation';
  end if;

  select (select count(*) from public.orders) + (select count(*) from public.payment_records) + (select count(*) from public.refunds)
    into v_money;
  if v_money <> 0 then
    raise exception 'F03-F05 ROLLBACK 멈춤: 주문·입금·환불 기록 %개가 있습니다. 돈 기록은 지우지 않습니다. 먼저 주인님 결정이 필요합니다.', v_money
      using errcode = 'check_violation';
  end if;

  execute 'select (select count(*) from public.notification_outbox where order_id is not null)
                + (select count(*) from public.notification_failures where order_id is not null)' into v_order_notes;
  if v_order_notes <> 0 then
    raise exception 'F03-F05 ROLLBACK 멈춤: 주문에 딸린 알림 기록 %개가 있습니다. 먼저 주인님 결정이 필요합니다.', v_order_notes
      using errcode = 'check_violation';
  end if;
  execute 'select (select count(*) from public.notification_outbox) + (select count(*) from public.notification_failures)'
    into v_campaign_notes;
  if v_campaign_notes <> 0 then
    raise notice 'F03-F05 ROLLBACK: 캠페인에만 딸린 알림 기록 %개를 표와 함께 지웁니다(보낸 적 없음).', v_campaign_notes;
  end if;
end;
$ops_rollback_guard$;

-- ---------------------------------------------------------------------
-- 5/5 되돌리기: 20261209160000 F05 알림 대기열
-- ---------------------------------------------------------------------
drop trigger orders_notify on public.orders;
drop trigger campaigns_notify on public.campaigns;
drop trigger orders_no_truncate on public.orders;
drop trigger payment_records_no_truncate on public.payment_records;
drop trigger refunds_no_truncate on public.refunds;
drop table public.notification_failures;   -- 보호·truncate 막기 트리거는 표와 함께 사라진다
drop table public.notification_outbox;
drop function public.notification_outbox_admin_cancel(uuid, uuid, text);
drop function public.notification_outbox_admin_list(uuid, text, integer);
drop function public.campaigns_notify();
drop function public.orders_notify();
drop function public.notification_enqueue(text, text, uuid, uuid, uuid, jsonb);
drop function public.notification_record_failure(text, text, uuid, uuid, text, text);
drop function public.notification_failures_guard();
drop function public.notification_outbox_guard();
drop function public.participation_no_truncate();

-- ---------------------------------------------------------------------
-- 4/5 되돌리기: 20261209155000 R4 목표 기준·입금 기한 제약 (옛 정의 그대로 다시 만듦)
-- ---------------------------------------------------------------------
alter table public.campaigns drop constraint campaigns_payment_deadline_window;
alter table public.campaigns drop constraint campaigns_goal_basis_check;
alter table public.campaigns add constraint campaigns_goal_basis_check
  check (goal_basis is null or goal_basis in ('verified', 'applied'));

-- ---------------------------------------------------------------------
-- 3/5 되돌리기: 20261209150000 F04 입금·환불
-- ---------------------------------------------------------------------
drop trigger payment_records_guard on public.payment_records;
drop trigger refunds_guard on public.refunds;
drop index public.refunds_one_open_per_order;
drop function public.participation_admin_list_orders(uuid, uuid);
drop function public.participation_admin_close_shortfall(uuid, uuid, text);
drop function public.participation_admin_refund_step(uuid, uuid, integer, text, text, text);
drop function public.participation_admin_cancel_order(uuid, uuid, integer, text);
drop function public.participation_admin_reject_report(uuid, uuid, integer, text);
drop function public.participation_admin_verify_payment(uuid, uuid, integer, bigint, text);
drop function public.participation_report_payment(uuid, uuid, integer, text);
drop function public.participation_lock_order(uuid);
drop function public.participation_admin_cancel_core(uuid, public.orders, text, text);
drop function public.participation_received_krw(uuid);
drop function public.participation_actor_is_admin(uuid);
drop function public.refunds_guard();
drop function public.payment_records_guard();
-- F03(삭제·truncate)과 F04(입력·수정·삭제·truncate)가 회수한 service_role 쓰기 권한을 적용 전처럼 돌려준다.
grant insert, update, delete, truncate on table public.orders, public.payment_records, public.refunds to service_role;

-- ---------------------------------------------------------------------
-- 2/5 되돌리기: 20261209140000 R3 정책 값 (정책 한 줄은 아래 F03 표와 함께 사라짐)
-- ---------------------------------------------------------------------
drop trigger campaigns_payment_deadline_follow on public.campaigns;
drop function public.campaigns_payment_deadline_follow();
alter table public.campaigns alter column goal_basis drop default;
alter table public.campaigns alter column reservation_ttl drop default;
alter table public.campaigns alter column per_user_limit drop default;

-- ---------------------------------------------------------------------
-- 1/5 되돌리기: 20261209130000 F03 참여·취소
-- ---------------------------------------------------------------------
drop function public.participation_campaign_summary(uuid);
drop function public.participation_expire_due();
drop function public.participation_cancel(uuid, uuid, integer, text);
drop function public.participation_apply(uuid, uuid, integer, text, text);
drop function public.participation_expire_campaign(uuid);
drop function public.participation_apply_replay(public.orders, uuid, integer);
drop function public.participation_result(text, text, public.orders, boolean, jsonb);
drop table public.participation_policy;

commit;

-- 확인(한 줄): 남은 새 객체 0, goal_basis 옛 정의, service_role 쓰기 권한 돌아옴. 이어서 PRECHECK.sql의 state = before 확인.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'participation\_%' or p.proname like 'notification\_%')) as left_functions,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('participation_policy', 'notification_outbox', 'notification_failures')) as left_tables,
  (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.campaigns'::regclass and conname = 'campaigns_goal_basis_check') as goal_basis_def,
  has_table_privilege('service_role', 'public.orders', 'INSERT') and has_table_privilege('service_role', 'public.refunds', 'TRUNCATE') as sr_write_back;
