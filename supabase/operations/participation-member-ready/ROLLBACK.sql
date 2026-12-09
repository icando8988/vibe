-- BE-MEMBER-PARTICIPATION R2 되돌리기. 2026-12-09 Claude-backend
-- 한 트랜잭션. 새 함수 8개, 캠페인 열 payment_account_id, 표 participation_bank_accounts·participation_live_switch를 지운다.
-- 주의: 입력한 입금 계좌와 스위치 기록이 함께 지워진다(감사 기록 audit_events는 남음). 되돌린 뒤 다시 적용하면 계좌를 다시 넣어야 한다.
-- 알림 종류: 새 두 종류 알림이 이미 쌓였으면(대기열은 지울 수 없음) 목록을 넓힌 채로 두고 알림(NOTICE)만 낸다. 없으면 옛 15개로 되돌린다.
-- 멈춤: 적용한 판이 아님(새 함수 본문 지문 다름·객체 빠짐).
-- 되돌리면 서버의 DB 스위치 확인이 실패해 참여 기능은 모두 '지금은 처리할 수 없습니다'(NOT_CONFIGURED)가 된다. 서버도 함께 되돌리거나 환경 변수를 끈다.
begin;

do $ops_rollback_guard$
begin
  if not (coalesce((select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_live_enabled()')) in ('72c10505c1cafc7dde9edf55539cd439', 'c0151655f519324a86d49708a5f63b3e')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_get_live_switch(uuid)')) in ('a7b805fe5972b3d9e026325683d681c4', '8e5c1edd7d000c92adf5f49dbf0e6a44')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_set_live_switch(uuid,boolean,text)')) in ('60dd58d094cead86817b3acf71e46a87', '307178a3e47d41e25d4b7d8b44242fb6')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_account_last4(text)')) in ('94d4eae6c1ef8f7086f19327ad8a523f', 'b2dc91d8ecf2f286d9b640ab46e04256')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_list_bank_accounts(uuid)')) in ('0175f359c3e4e09f7a744f2c6add46ac', 'a3f8d110c051438e31f80f6f338eed1d')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_save_bank_account(uuid,uuid,text,text,text,boolean,boolean,text)')) in ('50441213fc7e1e9261db4b6c4bbfb7ff', '748556d5f8b90fb440856928c2546aff')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_set_campaign_account(uuid,uuid,uuid,text)')) in ('e5300192ebac19d2e2a6228343178216', 'f5beda5c9352c18e828f39a55de49d03')
        and (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.participation_member_orders(uuid,uuid)')) in ('8c0cb541ed0909a0db5242ce8f808363', '7cdd65eb0be4f298d64a8f4fa16ef1b1'), false)
      and to_regclass('public.participation_live_switch') is not null
      and to_regclass('public.participation_bank_accounts') is not null
      and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'payment_account_id')) then
    raise exception '회원 준비 ROLLBACK 멈춤: 적용한 판이 아닙니다. PRECHECK 결과를 알리세요.' using errcode = 'check_violation';
  end if;
end;
$ops_rollback_guard$;

drop function public.participation_live_enabled();
drop function public.participation_admin_get_live_switch(uuid);
drop function public.participation_admin_set_live_switch(uuid, boolean, text);
drop function public.participation_account_last4(text);
drop function public.participation_admin_list_bank_accounts(uuid);
drop function public.participation_admin_save_bank_account(uuid, uuid, text, text, text, boolean, boolean, text);
drop function public.participation_admin_set_campaign_account(uuid, uuid, uuid, text);
drop function public.participation_member_orders(uuid, uuid);
alter table public.campaigns drop column payment_account_id;
drop table public.participation_bank_accounts;
drop table public.participation_live_switch;

do $ops_rollback_kinds$
begin
  -- 옛 15종 밖 알림(R2 두 종류, R3 뒤라면 R3 종류까지)이 하나라도 남아 있으면 제약을 좁히지 않는다.
  if exists (select 1 from public.notification_outbox o where o.kind not in (
    'member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected',
    'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed',
    'member.refund_rejected', 'member.goal_reached',
    'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached',
    'admin.campaign_cancelled'
  )) then
    raise notice '회원 준비 ROLLBACK: 옛 목록(15종) 밖 알림이 쌓여 있어 알림 종류 목록은 넓힌 채로 둡니다.';
  else
    alter table public.notification_outbox drop constraint notification_outbox_kind_check;
    alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in (
    'member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected',
    'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed',
    'member.refund_rejected', 'member.goal_reached',
    'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached',
    'admin.campaign_cancelled'
  ));
  end if;
end;
$ops_rollback_kinds$;

commit;
