-- F03~F05 참여·입금·환불·알림 대기열 운영 적용 전·뒤 확인(읽기만, 결과 한 줄). BE-F03-F05 운영 준비물, 2026-12-09 Claude-backend
-- 아무것도 바꾸지 않는다(select 한 문장). 적용 전에 한 번, APPLY.sql 뒤에 한 번 돌린다.
--
-- 대상 migration 5개(이 순서): 20261209130000 F03 참여·취소 → 20261209140000 R3 정책 값 → 20261209150000 F04 입금·환불
--   → 20261209155000 R4 목표 기준·입금 기한 제약 → 20261209160000 F05 알림 대기열
--
-- 맨 앞 세 칸이 판정이다.
--   state        before(아직 안 함) / after(다 됨) / partial(일부만 있음 = 멈추고 알리기)
--   ok_to_apply  적용 전 기대값과 모두 같으면 true. false면 적용하지 말고 이 한 줄을 그대로 Claude-master에 알리기.
--   applied_ok   적용 뒤 기대값과 모두 같으면 true.
--
-- 칸별 기대값                        적용 전                                    적용 뒤
--   new_tables / new_functions / new_triggers / new_index / deadline_window_con
--                                       0 / 0 / 0 / 0 / 0                          3 / 30 / 13 / 1 / 1
--   goal_basis_def                    CHECK (((goal_basis IS NULL) OR (goal_basis = ANY (ARRAY['verified'::text, 'applied'::text]))))
--                                                                                  CHECK (((goal_basis IS NULL) OR (goal_basis = 'verified'::text)))
--   goal_basis_checks                 1                                           1
--   campaign_defaults                 <null>|<null>|<null>                         'verified'::text|'72:00:00'::interval|5
--                                     (goal_basis | reservation_ttl | per_user_limit 기본값)
--   con_md5 (campaigns·orders·payment_records·refunds 제약 정의 전체 지문, NOT NULL 제외, C 정렬)
--                                     b4e8544f6ab745a7f1dcd1d45bf965e8                    0e8186b96e54f9dbb40bad90f22fa241
--     R2(12-09 운영 PRECHECK 멈춤): 처음 기대값 b12f9b03은 PGlite(PG18)가 NOT NULL 36개를 제약으로 넣어 잰 값이었다.
--     운영 제약 59개(results/OPS-PROD-CONSTRAINTS-20261209-CC-MASTER-01.json)는 PGlite의 NOT NULL 아닌 59개와 이름·정의까지
--     모두 같고(정의 차이 0), NOT NULL을 빼고 잰 PGlite 지문이 운영 값 b4e8544f와 같다.
--   cols_md5 (같은 네 표 + audit_events 열 이름·형식·null 허용 지문)
--                                     12a485524c31788198f5246ce0ab55c1                          (같음)
--   missing_cols                      ''(빈 글)                                   ''
--   base_triggers                     campaigns.campaigns_updated_at orders.orders_guard orders.orders_updated_at(같음, 새 트리거 13개는 셈에서 뺌)
--   sr_privs (service_role 표 권한)   orders:SIUDT payment_records:SIUDT refunds:SIUDT    orders:S payment_records:S refunds:S
--   client_privs (anon·authenticated) ''(빈 글, 표 단위 권한 없음, 같음, 새 표 3개에는 아무 권한 없음)
--   orders_guard_md5                  37a723b2a994719d905a0a3e5e30d409(LF) 또는 c099a41025b008dac2b3409a07a54a27(CRLF)   (같음)
--   set_updated_at_md5                1c4318bee4240d4113d86fad7eb15623(LF) 또는 608ef48381668ad5cc300914a52c93f5(CRLF)   (같음)
--   orders_total / payment_records_total / refunds_total
--                                     0 / 0 / 0 (실주문 없음. 하나라도 있으면 적용하지 말고 알리기)
--   orders_open                       0 (진행 중·취소 요청 주문)
--   campaigns_fill                    R3가 빈 정책 열을 채울 캠페인 수(정보). 적용 뒤 0
--   fill_snapshot                     그 캠페인의 채우기 전 값(되돌릴 때 근거로 이 한 줄을 보관). 없으면 null
--   applied_rows / deadline_bad_after_fill
--                                     0 / 0 (R4가 멈추는 조건: 목표 기준 applied, 입금 기한이 모집 기간 밖)
--   policy_version                    null(표 없음)                               dec002-003-20261209
--   outbox_rows / failures_rows       null(표 없음)                               0 / 0 (적용 직후)
--   audit_events_total                정보(바뀌지 않아야 함)
select
  case
    when s.new_tables = 0 and s.new_functions = 0 and s.new_triggers = 0 and s.new_index = 0 and s.deadline_window_con = 0
         and s.goal_basis_def = 'CHECK (((goal_basis IS NULL) OR (goal_basis = ANY (ARRAY[''verified''::text, ''applied''::text]))))'
      then 'before'
    when s.new_tables = 3 and s.new_functions = 30 and s.new_triggers = 13 and s.new_index = 1 and s.deadline_window_con = 1
         and s.goal_basis_def = 'CHECK (((goal_basis IS NULL) OR (goal_basis = ''verified''::text)))'
      then 'after'
    else 'partial'
  end as state,
  (s.new_tables = 0 and s.new_functions = 0 and s.new_triggers = 0 and s.new_index = 0 and s.deadline_window_con = 0
   and s.goal_basis_def = 'CHECK (((goal_basis IS NULL) OR (goal_basis = ANY (ARRAY[''verified''::text, ''applied''::text]))))'
   and s.goal_basis_checks = 1 and s.applied_rows = 0 and s.deadline_bad_after_fill = 0
   and s.campaign_defaults = '<null>|<null>|<null>'
   and s.con_md5 = 'b4e8544f6ab745a7f1dcd1d45bf965e8' and s.cols_md5 = '12a485524c31788198f5246ce0ab55c1' and s.missing_cols = ''
   and s.base_triggers = 'campaigns.campaigns_updated_at orders.orders_guard orders.orders_updated_at'
   and s.sr_privs = 'orders:SIUDT payment_records:SIUDT refunds:SIUDT'
   and s.client_privs = ''
   and s.orders_guard_md5 in ('37a723b2a994719d905a0a3e5e30d409', 'c099a41025b008dac2b3409a07a54a27')
   and s.set_updated_at_md5 in ('1c4318bee4240d4113d86fad7eb15623', '608ef48381668ad5cc300914a52c93f5')
   and s.orders_total = 0 and s.payment_records_total = 0 and s.refunds_total = 0) as ok_to_apply,
  (s.new_tables = 3 and s.new_functions = 30 and s.new_triggers = 13 and s.new_index = 1 and s.deadline_window_con = 1
   and s.goal_basis_def = 'CHECK (((goal_basis IS NULL) OR (goal_basis = ''verified''::text)))'
   and s.goal_basis_checks = 1 and s.campaigns_fill = 0
   and s.campaign_defaults = '''verified''::text|''72:00:00''::interval|5'
   and s.con_md5 = '0e8186b96e54f9dbb40bad90f22fa241' and s.cols_md5 = '12a485524c31788198f5246ce0ab55c1' and s.missing_cols = ''
   and s.base_triggers = 'campaigns.campaigns_updated_at orders.orders_guard orders.orders_updated_at'
   and s.sr_privs = 'orders:S payment_records:S refunds:S'
   and s.client_privs = ''
   and s.orders_guard_md5 in ('37a723b2a994719d905a0a3e5e30d409', 'c099a41025b008dac2b3409a07a54a27')
   and s.set_updated_at_md5 in ('1c4318bee4240d4113d86fad7eb15623', '608ef48381668ad5cc300914a52c93f5')
   and s.policy_version is not distinct from 'dec002-003-20261209') as applied_ok,
  s.*
from (
  select
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname in ('participation_policy', 'notification_outbox', 'notification_failures')) as new_tables,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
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
        'notification_outbox_admin_cancel')) as new_functions,
    (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and not t.tgisinternal and c.relname || '.' || t.tgname in (
        'participation_policy.participation_policy_updated_at', 'campaigns.campaigns_payment_deadline_follow',
        'payment_records.payment_records_guard', 'refunds.refunds_guard',
        'orders.orders_no_truncate', 'payment_records.payment_records_no_truncate', 'refunds.refunds_no_truncate',
        'notification_outbox.notification_outbox_guard', 'notification_outbox.notification_outbox_no_truncate',
        'notification_failures.notification_failures_guard', 'notification_failures.notification_failures_no_truncate',
        'orders.orders_notify', 'campaigns.campaigns_notify')) as new_triggers,
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'i' and c.relname = 'refunds_one_open_per_order') as new_index,
    (select count(*) from pg_constraint co where co.conrelid = 'public.campaigns'::regclass
      and co.conname = 'campaigns_payment_deadline_window') as deadline_window_con,
    (select pg_get_constraintdef(co.oid) from pg_constraint co where co.conrelid = 'public.campaigns'::regclass
      and co.conname = 'campaigns_goal_basis_check' and co.contype = 'c') as goal_basis_def,
    (select count(*) from pg_constraint co where co.conrelid = 'public.campaigns'::regclass and co.contype = 'c'
      and pg_get_constraintdef(co.oid) like '%goal_basis%') as goal_basis_checks,
    (select string_agg(coalesce(column_default, '<null>'), '|' order by array_position(array['goal_basis', 'reservation_ttl', 'per_user_limit']::text[], column_name::text))
      from information_schema.columns where table_schema = 'public' and table_name = 'campaigns'
        and column_name in ('goal_basis', 'reservation_ttl', 'per_user_limit')) as campaign_defaults,
    (select md5(string_agg(r.relname || '.' || co.conname || '=' || pg_get_constraintdef(co.oid), E'\n'
                           order by r.relname collate "C", co.conname collate "C"))
      from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace
      where n.nspname = 'public' and r.relname in ('campaigns', 'orders', 'payment_records', 'refunds')
        and co.contype <> 'n') as con_md5,  -- PG18은 NOT NULL도 제약 목록에 넣어 버전마다 달라짐. NOT NULL은 cols_md5의 is_nullable로 본다
    (select md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable, E'\n' order by table_name, column_name))
      from information_schema.columns where table_schema = 'public'
        and table_name in ('campaigns', 'orders', 'payment_records', 'refunds', 'audit_events')) as cols_md5,
    (select coalesce(string_agg(x.t || '.' || x.c, ' ' order by x.t, x.c), '')
      from (values ('profiles', 'id'), ('profiles', 'approval_status'), ('profiles', 'display_name'),
                   ('role_assignments', 'user_id'), ('role_assignments', 'role'),
                   ('books', 'id'), ('books', 'project_id'), ('books', 'format'), ('books', 'publication_status'),
                   ('projects', 'id'), ('projects', 'publication_status'),
                   ('audit_events', 'actor_id'), ('audit_events', 'actor_kind'), ('audit_events', 'action'),
                   ('audit_events', 'target_type'), ('audit_events', 'target_id'), ('audit_events', 'reason'), ('audit_events', 'detail'),
                   ('orders', 'version'), ('orders', 'expires_at'), ('orders', 'inventory_released_at'), ('orders', 'idempotency_key'),
                   ('campaigns', 'goal_first_reached_at'), ('campaigns', 'payment_deadline_at'), ('campaigns', 'recruitment_status'))
             as x(t, c)
      where not exists (select 1 from information_schema.columns ic
                        where ic.table_schema = 'public' and ic.table_name = x.t and ic.column_name = x.c)) as missing_cols,
    (select coalesce(string_agg(c.relname || '.' || t.tgname, ' ' order by c.relname, t.tgname), '')
      from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and not t.tgisinternal and c.relname in ('campaigns', 'orders', 'payment_records', 'refunds')
        and c.relname || '.' || t.tgname not in (
          'campaigns.campaigns_payment_deadline_follow', 'payment_records.payment_records_guard', 'refunds.refunds_guard',
          'orders.orders_no_truncate', 'payment_records.payment_records_no_truncate', 'refunds.refunds_no_truncate',
          'orders.orders_notify', 'campaigns.campaigns_notify')) as base_triggers,
    (select string_agg(x.t || ':' ||
        concat(case when has_table_privilege('service_role', 'public.' || x.t, 'SELECT') then 'S' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'INSERT') then 'I' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'UPDATE') then 'U' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'DELETE') then 'D' end,
               case when has_table_privilege('service_role', 'public.' || x.t, 'TRUNCATE') then 'T' end), ' ' order by x.t)
      from (values ('orders'), ('payment_records'), ('refunds')) as x(t)) as sr_privs,
    (select coalesce(string_agg(y.r || '@' || y.t || ':' || y.p, ' ' order by y.r, y.t), '')
      from (select r.r, x.t,
                   concat(case when has_table_privilege(r.r, c.oid, 'SELECT') then 'S' end,
                          case when has_table_privilege(r.r, c.oid, 'INSERT') then 'I' end,
                          case when has_table_privilege(r.r, c.oid, 'UPDATE') then 'U' end,
                          case when has_table_privilege(r.r, c.oid, 'DELETE') then 'D' end,
                          case when has_table_privilege(r.r, c.oid, 'TRUNCATE') then 'T' end) as p
            from (values ('anon'), ('authenticated')) as r(r)
            cross join (values ('campaigns'), ('orders'), ('payment_records'), ('refunds'), ('audit_events'),
                               ('participation_policy'), ('notification_outbox'), ('notification_failures')) as x(t)
            join pg_class c on c.oid = to_regclass('public.' || x.t)) y
      where y.p <> '') as client_privs,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'orders_guard_update') as orders_guard_md5,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'set_updated_at') as set_updated_at_md5,
    (select count(*) from public.orders) as orders_total,
    (select count(*) from public.orders where order_status in ('active', 'cancellation_requested')) as orders_open,
    (select count(*) from public.payment_records) as payment_records_total,
    (select count(*) from public.refunds) as refunds_total,
    (select count(*) from public.audit_events) as audit_events_total,
    (select count(*) from public.campaigns) as campaigns_total,
    (select count(*) from public.campaigns
      where goal_basis is null or reservation_ttl is null or per_user_limit is null
         or (payment_deadline_at is null and closes_at is not null)) as campaigns_fill,
    (select jsonb_agg(jsonb_build_object('id', id, 'goal_basis', goal_basis, 'reservation_ttl', reservation_ttl::text,
                                         'per_user_limit', per_user_limit, 'payment_deadline_at', payment_deadline_at) order by id)
      from public.campaigns
      where goal_basis is null or reservation_ttl is null or per_user_limit is null
         or (payment_deadline_at is null and closes_at is not null)) as fill_snapshot,
    (select count(*) from public.campaigns where goal_basis = 'applied') as applied_rows,
    (select count(*) from public.campaigns
      where coalesce(payment_deadline_at, closes_at) > closes_at
         or coalesce(payment_deadline_at, closes_at) <= opens_at) as deadline_bad_after_fill,
    case when to_regclass('public.participation_policy') is null then null
      else (xpath('/row/v/text()', query_to_xml('select policy_version as v from public.participation_policy', false, true, '')))[1]::text
    end as policy_version,
    case when to_regclass('public.notification_outbox') is null then null
      else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.notification_outbox', false, true, '')))[1]::text::bigint
    end as outbox_rows,
    case when to_regclass('public.notification_failures') is null then null
      else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.notification_failures', false, true, '')))[1]::text::bigint
    end as failures_rows
) s;
