-- 관리자 캠페인 목록·신청 거르기·실패 알림 다시 보내기 되돌리기. BE-ADMIN-PARTICIPATION-API, 2026-12-09 Claude-backend
-- 한 트랜잭션. 새 함수 4개와 새 색인 1개만 지운다(기존 객체는 이 migration이 안 바꿨으므로 되살릴 것 없음).
-- 감사 기록(notification.retry)과 보낼 차례로 되돌린 알림 상태는 그대로 둔다.
-- 멈춤: 적용된 상태가 아님(새 함수 4개·새 색인이 모두 있지 않음).
begin;

do $ops_rollback_guard$
declare
  v_fn bigint;
begin
  select count(*) into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('participation_admin_list_campaigns', 'participation_admin_search_orders', 'participation_admin_order_json', 'notification_outbox_admin_retry');
  if v_fn <> 4 or to_regclass('public.orders_created_at_idx') is null then
    raise exception '관리자 목록 ROLLBACK 멈춤: 적용된 상태가 아닙니다(함수 %/4). PRECHECK 결과를 알리세요.', v_fn using errcode = 'check_violation';
  end if;
end;
$ops_rollback_guard$;

drop function public.notification_outbox_admin_retry(uuid, uuid, text);
drop function public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer);
drop function public.participation_admin_list_campaigns(uuid);
drop function public.participation_admin_order_json(public.orders);
drop index public.orders_created_at_idx;

commit;

-- 확인(한 줄): left_functions 0, index_left false. 이어서 PRECHECK state = before.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('participation_admin_list_campaigns', 'participation_admin_search_orders', 'participation_admin_order_json', 'notification_outbox_admin_retry')) as left_functions,
  to_regclass('public.orders_created_at_idx') is not null as index_left;
