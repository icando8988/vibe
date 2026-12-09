-- 관리자 캠페인 목록·신청 거르기·실패 알림 다시 보내기 운영 적용 전·뒤 확인(읽기만, 결과 한 줄). BE-ADMIN-PARTICIPATION-API, 2026-12-09 Claude-backend
-- 아무것도 바꾸지 않는다. 적용 전에 한 번, APPLY.sql 뒤에 한 번 돌린다.
-- 대상 migration: 20261209180000_participation_admin_lists_retry.sql (F03~F05와 R5가 적용된 운영 DB 위)
--
-- 맨 앞 세 칸이 판정: state(before / after / partial), ok_to_apply, applied_ok. false면 적용하지 말고 이 한 줄을 알리기.
--
-- 칸별 기대값                    적용 전                         적용 뒤
--   r5_applied (R5 함수 3개 + 새 환불 색인)  true                  true
--   new_functions                 0                                4 (캠페인 목록·신청 거르기·줄 모양·다시 보내기)
--   new_index (orders_created_at_idx)  false                       true
--   con_md5 (campaigns·orders·payment_records·refunds 제약, NOT NULL 제외, C 정렬; 이 migration은 제약을 안 바꿈)
--                                 0e8186b96e54f9dbb40bad90f22fa241  (같음)
--   outbox_con_md5 (notification_outbox 제약, 같은 계산식; 안 바뀜)  정보(전후 같아야 함)
--   sr_exec / client_exec / hidden_exec (실행 가능 수)  0 / 0 / 0   3 / 0 / 0
--     sr_exec = service_role이 부를 수 있는 API 수, client_exec = anon·authenticated가 부를 수 있는 새 함수 수,
--     hidden_exec = 내부 줄 모양 함수를 부를 수 있는 역할 수
--   notifications_failed / orders_total  정보
select
  case
    when s.r5_applied and s.new_functions = 0 and not s.new_index then 'before'
    when s.r5_applied and s.new_functions = 4 and s.new_index then 'after'
    else 'partial'
  end as state,
  (s.r5_applied and s.new_functions = 0 and not s.new_index
   and s.con_md5 = '0e8186b96e54f9dbb40bad90f22fa241' and s.client_exec = 0) as ok_to_apply,
  (s.r5_applied and s.new_functions = 4 and s.new_index
   and s.con_md5 = '0e8186b96e54f9dbb40bad90f22fa241' and s.sr_exec = 3 and s.client_exec = 0 and s.hidden_exec = 0) as applied_ok,
  s.*
from (
  select
    ((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment', 'refunds_amount_guard')) = 3
     and to_regclass('public.refunds_one_active_per_order') is not null) as r5_applied,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('participation_admin_list_campaigns', 'participation_admin_search_orders',
                          'participation_admin_order_json', 'notification_outbox_admin_retry')) as new_functions,
    to_regclass('public.orders_created_at_idx') is not null as new_index,
    (select md5(string_agg(r.relname || '.' || co.conname || '=' || pg_get_constraintdef(co.oid), E'\n'
                           order by r.relname collate "C", co.conname collate "C"))
      from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace
      where n.nspname = 'public' and r.relname in ('campaigns', 'orders', 'payment_records', 'refunds')
        and co.contype <> 'n') as con_md5,
    (select md5(string_agg(co.conname || '=' || pg_get_constraintdef(co.oid), E'\n' order by co.conname collate "C"))
      from pg_constraint co
      where co.conrelid = to_regclass('public.notification_outbox') and co.contype <> 'n') as outbox_con_md5,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('participation_admin_list_campaigns', 'participation_admin_search_orders', 'notification_outbox_admin_retry')
        and has_function_privilege('service_role', p.oid, 'EXECUTE')) as sr_exec,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated')) as r(r)
      where n.nspname = 'public'
        and p.proname in ('participation_admin_list_campaigns', 'participation_admin_search_orders',
                          'participation_admin_order_json', 'notification_outbox_admin_retry')
        and has_function_privilege(r.r, p.oid, 'EXECUTE')) as client_exec,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       cross join (values ('anon'), ('authenticated'), ('service_role')) as r(r)
      where n.nspname = 'public' and p.proname = 'participation_admin_order_json'
        and has_function_privilege(r.r, p.oid, 'EXECUTE')) as hidden_exec,
    (select count(*) from public.notification_outbox x where x.status = 'failed') as notifications_failed,
    (select count(*) from public.orders) as orders_total
) s;
