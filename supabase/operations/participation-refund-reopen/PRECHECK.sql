-- F04 R5 반려 환불 다시 접수·늦게 온 돈 운영 적용 전·뒤 확인(읽기만, 결과 한 줄). BE-F04-R5, 2026-12-09 Claude-backend
-- 아무것도 바꾸지 않는다. 적용 전에 한 번, APPLY.sql 뒤에 한 번 돌린다.
-- 대상 migration: 20261209170000_participation_refund_reopen_late_money.sql (F03~F05 적용된 운영 DB 위)
--
-- 맨 앞 세 칸이 판정: state(before / after / partial), ok_to_apply, applied_ok. false면 적용하지 말고 이 한 줄을 알리기.
--
-- 칸별 기대값                    적용 전                                       적용 뒤
--   guard_md5 (orders_guard_update 본문, LF·CRLF 둘 다 허용)
--                                 37a723b2a994719d905a0a3e5e30d409(LF)            fbd75411b329517cc72988805bdb40b3(LF)
--                                 c099a41025b008dac2b3409a07a54a27(CRLF)          9b4263c68956590f329be5f6a68fa163(CRLF)
--   new_functions                 0                                              3 (반려 취소·늦은 돈·금액 트리거 함수)
--   old_index / new_index         true / false                                   false / true
--   amount_trigger                0                                              1
--   f03_f05                       true (F03~F05 적용됨)                           true
--   con_md5 (campaigns·orders·payment_records·refunds 제약, NOT NULL 제외, C 정렬; 이 migration은 제약을 안 바꿈)
--                                 0e8186b96e54f9dbb40bad90f22fa241                (같음)
--   sr_privs (service_role 표 권한) orders:S payment_records:S refunds:S          (같음)
--   sr_exec / client_exec (새 함수 실행 가능 수)  0 / 0                           2 / 0
--   active_dup (진행 중 환불이 둘 이상인 주문)   0                                0
--   multi_refund_orders (진행 중·완료 환불이 둘 이상인 주문, 정보. 1 이상이면 ROLLBACK이 멈춤)  0
--   orders_total / payment_records_total / refunds_total  정보(실거래 꺼짐이라 0이어야 정상)
select
  case
    when s.new_functions = 0 and s.old_index and not s.new_index and s.amount_trigger = 0
         and s.guard_md5 in ('37a723b2a994719d905a0a3e5e30d409', 'c099a41025b008dac2b3409a07a54a27') then 'before'
    when s.new_functions = 3 and not s.old_index and s.new_index and s.amount_trigger = 1
         and s.guard_md5 in ('fbd75411b329517cc72988805bdb40b3', '9b4263c68956590f329be5f6a68fa163') then 'after'
    else 'partial'
  end as state,
  (s.new_functions = 0 and s.old_index and not s.new_index and s.amount_trigger = 0
   and s.guard_md5 in ('37a723b2a994719d905a0a3e5e30d409', 'c099a41025b008dac2b3409a07a54a27')
   and s.f03_f05 and s.active_dup = 0 and s.con_md5 = '0e8186b96e54f9dbb40bad90f22fa241'
   and s.sr_privs = 'orders:S payment_records:S refunds:S' and s.client_exec = 0) as ok_to_apply,
  (s.new_functions = 3 and not s.old_index and s.new_index and s.amount_trigger = 1
   and s.guard_md5 in ('fbd75411b329517cc72988805bdb40b3', '9b4263c68956590f329be5f6a68fa163')
   and s.f03_f05 and s.active_dup = 0 and s.con_md5 = '0e8186b96e54f9dbb40bad90f22fa241'
   and s.sr_privs = 'orders:S payment_records:S refunds:S' and s.sr_exec = 2 and s.client_exec = 0) as applied_ok,
  s.*
from (
  select
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'orders_guard_update') as guard_md5,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment', 'refunds_amount_guard')) as new_functions,
    to_regclass('public.refunds_one_open_per_order') is not null as old_index,
    to_regclass('public.refunds_one_active_per_order') is not null as new_index,
    (select count(*) from pg_trigger t where t.tgrelid = 'public.refunds'::regclass and t.tgname = 'refunds_amount_guard' and not t.tgisinternal) as amount_trigger,
    (to_regclass('public.notification_outbox') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'participation_admin_refund_step')) as f03_f05,
    (select md5(string_agg(r.relname || '.' || co.conname || '=' || pg_get_constraintdef(co.oid), E'\n'
                           order by r.relname collate "C", co.conname collate "C"))
      from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace
      where n.nspname = 'public' and r.relname in ('campaigns', 'orders', 'payment_records', 'refunds')
        and co.contype <> 'n') as con_md5,
    (select string_agg(x.t || ':' ||
        concat(case when has_table_privilege('service_role', 'public.' || x.t, 'SELECT') then 'S' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'INSERT') then 'I' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'UPDATE') then 'U' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'DELETE') then 'D' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'TRUNCATE') then 'T' end), ' ' order by x.t)
      from (values ('orders'), ('payment_records'), ('refunds')) as x(t)) as sr_privs,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment')
        and has_function_privilege('service_role', p.oid, 'EXECUTE')) as sr_exec,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated')) as r(r)
      where n.nspname = 'public'
        and p.proname in ('participation_admin_reopen_refund', 'participation_admin_record_late_payment', 'refunds_amount_guard')
        and has_function_privilege(r.r, p.oid, 'EXECUTE')) as client_exec,
    (select count(*) from (select r.order_id from public.refunds r where r.status in ('requested', 'processing')
                           group by r.order_id having count(*) > 1) d) as active_dup,
    (select count(*) from (select r.order_id from public.refunds r where r.status in ('requested', 'processing', 'completed')
                           group by r.order_id having count(*) > 1) d) as multi_refund_orders,
    (select count(*) from public.orders) as orders_total,
    (select count(*) from public.payment_records) as payment_records_total,
    (select count(*) from public.refunds) as refunds_total
) s;
