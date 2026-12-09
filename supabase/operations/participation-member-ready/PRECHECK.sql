-- BE-MEMBER-PARTICIPATION R2 회원 신청 준비 묶음 적용 전·뒤 확인(읽기만, 결과 한 줄). 2026-12-09 Claude-backend
-- 맨 앞 세 칸이 판정: state(before / after / partial), ok_to_apply, applied_ok. false면 적용하지 말고 이 한 줄을 알리기.
--   f05_ready      F03~F05 함수 있음
--   kinds_old      알림 종류가 옛 목록 15개 그대로(적용 전 조건. 새 종류 알림이 쌓인 뒤 ROLLBACK한 경우는 17개여도 적용 가능)
--   kinds_new      알림 종류가 새 목록 17개(적용 뒤 조건)
--   new_objects    새 함수 8·표 2·캠페인 열 1 중 있는 수(적용 전 0, 뒤 11)
--   fns_match      새 함수 8개 본문 지문이 이 판(LF·CRLF)
--   sr_exec        서버 실행 함수 7개 중 service_role 실행 가능 수(뒤 7)
--   client_exec    새 함수 중 anon·authenticated 실행 가능 수(0이어야), hidden_exec: 내부 함수 last4 service_role 실행(false)
--   스위치·계좌 상태는 README 켜기 점검표의 조회문으로 본다.
select
  case
    when s.f05_ready and (s.kinds_old or s.kinds_new) and s.new_objects = 0 then 'before'
    when s.f05_ready and s.kinds_new and s.new_objects = 11 and s.fns_match and s.sr_exec = 7 and s.client_exec = 0 and not s.hidden_exec then 'after'
    else 'partial'
  end as state,
  (s.f05_ready and (s.kinds_old or s.kinds_new) and s.new_objects = 0) as ok_to_apply,
  (s.f05_ready and s.kinds_new and s.new_objects = 11 and s.fns_match and s.sr_exec = 7 and s.client_exec = 0 and not s.hidden_exec) as applied_ok,
  s.*
from (
  select
    (to_regprocedure('public.participation_report_payment(uuid,uuid,integer,text)') is not null
      and to_regprocedure('public.participation_actor_is_admin(uuid)') is not null
      and to_regprocedure('public.notification_enqueue(text,text,uuid,uuid,uuid,jsonb)') is not null) as f05_ready,
    coalesce((select array_agg(m[1] order by m[1] collate "C") from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') as m
      where c.conrelid = 'public.notification_outbox'::regclass and c.conname = 'notification_outbox_kind_check') = array['admin.campaign_cancelled', 'admin.cancellation_requested', 'admin.goal_reached', 'admin.payment_mismatch', 'admin.payment_reported', 'member.goal_reached', 'member.order_applied', 'member.order_cancelled', 'member.order_expired', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.payment_verified', 'member.refund_completed', 'member.refund_rejected', 'member.refund_requested']::text[], false) as kinds_old,
    coalesce((select array_agg(m[1] order by m[1] collate "C") from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') as m
      where c.conrelid = 'public.notification_outbox'::regclass and c.conname = 'notification_outbox_kind_check') = array['admin.bank_account_changed', 'admin.campaign_cancelled', 'admin.cancellation_requested', 'admin.goal_reached', 'admin.live_switch_changed', 'admin.payment_mismatch', 'admin.payment_reported', 'member.goal_reached', 'member.order_applied', 'member.order_cancelled', 'member.order_expired', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.payment_verified', 'member.refund_completed', 'member.refund_rejected', 'member.refund_requested']::text[], false) as kinds_new,
    ((select count(*) from unnest(array['public.participation_live_enabled()', 'public.participation_admin_get_live_switch(uuid)', 'public.participation_admin_set_live_switch(uuid,boolean,text)', 'public.participation_account_last4(text)', 'public.participation_admin_list_bank_accounts(uuid)', 'public.participation_admin_save_bank_account(uuid,uuid,text,text,text,boolean,boolean,text)', 'public.participation_admin_set_campaign_account(uuid,uuid,uuid,text)', 'public.participation_member_orders(uuid,uuid)']) f where to_regprocedure(f) is not null)
      + (to_regclass('public.participation_live_switch') is not null)::int
      + (to_regclass('public.participation_bank_accounts') is not null)::int
      + (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'payment_account_id'))::int as new_objects,
    coalesce((select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_live_enabled()')) in ('72c10505c1cafc7dde9edf55539cd439', 'c0151655f519324a86d49708a5f63b3e')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_get_live_switch(uuid)')) in ('a7b805fe5972b3d9e026325683d681c4', '8e5c1edd7d000c92adf5f49dbf0e6a44')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_set_live_switch(uuid,boolean,text)')) in ('60dd58d094cead86817b3acf71e46a87', '307178a3e47d41e25d4b7d8b44242fb6')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_account_last4(text)')) in ('94d4eae6c1ef8f7086f19327ad8a523f', 'b2dc91d8ecf2f286d9b640ab46e04256')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_list_bank_accounts(uuid)')) in ('0175f359c3e4e09f7a744f2c6add46ac', 'a3f8d110c051438e31f80f6f338eed1d')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_save_bank_account(uuid,uuid,text,text,text,boolean,boolean,text)')) in ('50441213fc7e1e9261db4b6c4bbfb7ff', '748556d5f8b90fb440856928c2546aff')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_set_campaign_account(uuid,uuid,uuid,text)')) in ('e5300192ebac19d2e2a6228343178216', 'f5beda5c9352c18e828f39a55de49d03')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_member_orders(uuid,uuid)')) in ('8c0cb541ed0909a0db5242ce8f808363', '7cdd65eb0be4f298d64a8f4fa16ef1b1'), false) as fns_match,
    (select count(*) from unnest(array['public.participation_live_enabled()', 'public.participation_admin_get_live_switch(uuid)', 'public.participation_admin_set_live_switch(uuid,boolean,text)', 'public.participation_admin_list_bank_accounts(uuid)', 'public.participation_admin_save_bank_account(uuid,uuid,text,text,text,boolean,boolean,text)', 'public.participation_admin_set_campaign_account(uuid,uuid,uuid,text)', 'public.participation_member_orders(uuid,uuid)']) f
      where to_regprocedure(f) is not null and has_function_privilege('service_role', to_regprocedure(f), 'EXECUTE'))::int as sr_exec,
    (select count(*) from unnest(array['public.participation_live_enabled()', 'public.participation_admin_get_live_switch(uuid)', 'public.participation_admin_set_live_switch(uuid,boolean,text)', 'public.participation_account_last4(text)', 'public.participation_admin_list_bank_accounts(uuid)', 'public.participation_admin_save_bank_account(uuid,uuid,text,text,text,boolean,boolean,text)', 'public.participation_admin_set_campaign_account(uuid,uuid,uuid,text)', 'public.participation_member_orders(uuid,uuid)']) f
      where to_regprocedure(f) is not null and (has_function_privilege('anon', to_regprocedure(f), 'EXECUTE')
        or has_function_privilege('authenticated', to_regprocedure(f), 'EXECUTE')))::int as client_exec,
    coalesce((select has_function_privilege('service_role', to_regprocedure('public.participation_account_last4(text)'), 'EXECUTE')
      where to_regprocedure('public.participation_account_last4(text)') is not null), false) as hidden_exec
) s;
