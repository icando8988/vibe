-- BE-MEMBER-PARTICIPATION R2 운영 적용(주인님 운영 DB 적용 승인 뒤에만). 2026-12-09 Claude-backend
-- 순서: PRECHECK.sql(ok_to_apply = true) → 이 파일 → PRECHECK.sql(applied_ok = true).
-- 한 트랜잭션. 아래 migration을 바이트 그대로 붙였다(자체 멈춤: F03~F05 없음, 새 객체 있음, 알림 종류 목록이 옛 15개와 다름). 손으로 고치지 않는다.
-- 적용 직후 DB 스위치는 꺼짐, 계좌 0개. 켜기 전 점검표: README.
-- 포함: 20261209200000_participation_member_ready.sql  sha256 019e199987db31dc37eebf304823a1cdb84d669d29443ffbffb57a3bf0f66464

begin;

-- >>>>> 20261209200000_participation_member_ready.sql 시작
-- BE-MEMBER-PARTICIPATION R2: 회원 신청을 켜기 위한 DB 준비 한 묶음. 2026-12-09 Claude-backend
-- 지시: Claude-master msg_c50fd8bc4aa9(회원 목록), msg_c14c5e4824b4(R2: 입금 계좌 + 즉시 끄기 DB 스위치).
--
-- 1. 알림 종류 두 가지 추가: admin.bank_account_changed, admin.live_switch_changed(주인님·관리자 알림, 대기열에만).
--    옛 목록 15개가 정확히 같을 때만 넓힌다(다르면 멈춤).
-- 2. 즉시 끄기 DB 스위치 participation_live_switch(한 줄, 기본 꺼짐).
--    실거래 켜짐 = 서버 환경 변수 TRANSACTIONS_ENABLED=on 그리고 이 스위치 on. 끄기는 이 스위치만으로 바로(배포 없음).
--    서버가 참여 DB 함수를 부르기 전마다 participation_live_enabled()를 확인한다. 바꾸기는 승인 관리자 함수로만(사유·감사·알림).
-- 3. 입금 계좌 participation_bank_accounts + 캠페인 열 payment_account_id(비면 사이트 기본 계좌).
--    관리자 함수로만 만들고 바꾼다(사유 필수·감사 기록·알림). 감사·알림에는 계좌번호 끝 네 자리만.
--    클라이언트(anon·authenticated)·service_role 직접 접근 없음. 계좌 값은 이 파일·코드·시험에 실제 값 없음(시험은 가짜 값).
-- 4. 회원 본인 신청 목록 participation_member_orders: 자기 것만, 상태 깃발, 진행 중(입금 전·입금 알림) 주문에만 입금 계좌.
--
-- 표 orders·payment_records·refunds와 기존 참여 함수 본문은 안 바꿈. 실거래는 환경 변수와 이 스위치가 모두 켜져야 열린다.

do $guard$
declare
  v_kinds text[];
begin
  if to_regprocedure('public.participation_report_payment(uuid,uuid,integer,text)') is null
     or to_regprocedure('public.participation_received_krw(uuid)') is null
     or to_regprocedure('public.participation_actor_is_admin(uuid)') is null
     or to_regprocedure('public.notification_enqueue(text,text,uuid,uuid,uuid,jsonb)') is null then
    raise exception '회원 준비 멈춤: F03~F05 함수가 없습니다.' using errcode = 'check_violation';
  end if;
  if to_regprocedure('public.participation_member_orders(uuid,uuid)') is not null
     or to_regclass('public.participation_live_switch') is not null
     or to_regclass('public.participation_bank_accounts') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'payment_account_id') then
    raise exception '회원 준비 멈춤: 새 객체가 이미 있습니다.' using errcode = 'check_violation';
  end if;
  select array_agg(m[1] order by m[1] collate "C") into v_kinds
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') as m
  where c.conrelid = 'public.notification_outbox'::regclass and c.conname = 'notification_outbox_kind_check';
  if v_kinds is distinct from array[
    'admin.campaign_cancelled', 'admin.cancellation_requested', 'admin.goal_reached', 'admin.payment_mismatch',
    'admin.payment_reported', 'member.goal_reached', 'member.order_applied', 'member.order_cancelled',
    'member.order_expired', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.payment_verified',
    'member.refund_completed', 'member.refund_rejected', 'member.refund_requested'
  ]::text[]
  -- 새 종류 알림이 쌓인 뒤 ROLLBACK하면 목록은 넓힌 채(17개)로 남는다. 그 상태에서 다시 적용해도 된다(아래 넓히기는 지우고 다시 만듦).
  and v_kinds is distinct from array[
    'admin.bank_account_changed', 'admin.campaign_cancelled', 'admin.cancellation_requested', 'admin.goal_reached',
    'admin.live_switch_changed', 'admin.payment_mismatch', 'admin.payment_reported', 'member.goal_reached',
    'member.order_applied', 'member.order_cancelled', 'member.order_expired', 'member.payment_mismatch',
    'member.payment_report_rejected', 'member.payment_verified', 'member.refund_completed', 'member.refund_rejected',
    'member.refund_requested'
  ]::text[] then
    raise exception '회원 준비 멈춤: 알림 종류 목록이 예상과 다릅니다(%).', v_kinds using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 1. 알림 종류 넓히기(KINDS-WIDEN)
-- ---------------------------------------------------------------------
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in (
    'member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected',
    'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed',
    'member.refund_rejected', 'member.goal_reached',
    'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached',
    'admin.campaign_cancelled',
    'admin.bank_account_changed', 'admin.live_switch_changed'
  ));

-- ---------------------------------------------------------------------
-- 2. 즉시 끄기 DB 스위치
-- ---------------------------------------------------------------------
create table public.participation_live_switch (
  id boolean primary key default true check (id),
  live_enabled boolean not null default false,
  changed_by uuid,
  changed_at timestamptz,
  reason text check (reason is null or char_length(reason) <= 500),
  updated_at timestamptz not null default now()
);
create trigger participation_live_switch_updated_at before update on public.participation_live_switch
  for each row execute function public.set_updated_at();
create trigger participation_live_switch_no_truncate before truncate on public.participation_live_switch
  for each statement execute function public.participation_no_truncate();
insert into public.participation_live_switch (id) values (true);
alter table public.participation_live_switch enable row level security;
revoke all on table public.participation_live_switch from public, anon, authenticated, service_role;

-- 서버가 참여 DB 함수를 부르기 전마다 확인(한 줄 읽기). 줄이 없으면 꺼짐.
create function public.participation_live_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.live_enabled from public.participation_live_switch s where s.id), false);
$$;

create function public.participation_admin_get_live_switch(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.participation_live_switch%rowtype;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  select * into v from public.participation_live_switch s where s.id;
  return public.participation_result(null, '실거래 스위치 상태입니다.', null, false,
    jsonb_build_object('live_enabled', coalesce(v.live_enabled, false), 'changed_at', v.changed_at,
      'changed_by_name', (select p.display_name from public.profiles p where p.id = v.changed_by), 'reason', v.reason));
end;
$$;

create function public.participation_admin_set_live_switch(p_actor_id uuid, p_enabled boolean, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.participation_live_switch%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
  v_audit bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 바꿀 수 있습니다.');
  end if;
  if p_enabled is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '켜기·끄기와 사유(500자까지)를 적어 주세요.');
  end if;
  select * into v from public.participation_live_switch s where s.id for update;
  if v.live_enabled = p_enabled then
    return public.participation_result(null, case when p_enabled then '이미 켜져 있습니다.' else '이미 꺼져 있습니다.' end, null, true,
      jsonb_build_object('live_enabled', v.live_enabled, 'changed_at', v.changed_at));
  end if;
  update public.participation_live_switch s
  set live_enabled = p_enabled, changed_by = p_actor_id, changed_at = now(), reason = v_reason
  where s.id returning * into v;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'participation.live_switch', 'participation_live_switch', 'site', v_reason,
          jsonb_build_object('from', not p_enabled, 'to', p_enabled))
  returning id into v_audit;
  perform public.notification_enqueue('admin.live_switch_changed:' || v_audit, 'admin.live_switch_changed', null, null, null,
    jsonb_build_object('live_enabled', p_enabled, 'changed_at', v.changed_at));
  return public.participation_result(null,
    case when p_enabled then 'DB 스위치를 켰습니다. 서버 환경 변수도 켜져 있어야 신청이 열립니다.' else '실거래를 바로 껐습니다.' end,
    null, false, jsonb_build_object('live_enabled', v.live_enabled, 'changed_at', v.changed_at));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 입금 계좌
-- ---------------------------------------------------------------------
create table public.participation_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  bank_name text not null check (char_length(bank_name) between 1 and 40 and bank_name = btrim(bank_name)),
  account_number text not null check (account_number ~ '^[0-9][0-9-]{4,38}[0-9]$' and account_number !~ '--'),
  holder_name text not null check (char_length(holder_name) between 1 and 40 and holder_name = btrim(holder_name)),
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint participation_bank_accounts_default_active check (not is_default or active)
);
create unique index participation_bank_accounts_one_default on public.participation_bank_accounts (is_default) where is_default;
create trigger participation_bank_accounts_updated_at before update on public.participation_bank_accounts
  for each row execute function public.set_updated_at();
create trigger participation_bank_accounts_no_truncate before truncate on public.participation_bank_accounts
  for each statement execute function public.participation_no_truncate();
alter table public.participation_bank_accounts enable row level security;
revoke all on table public.participation_bank_accounts from public, anon, authenticated, service_role;

-- 캠페인별 계좌(비면 사이트 기본 계좌). 회원·손님에게 주는 캠페인 열 목록(열 단위 권한)에는 넣지 않는다.
alter table public.campaigns add column payment_account_id uuid references public.participation_bank_accounts (id) on delete restrict;

-- 내부용: 계좌번호 끝 네 자리(감사·알림용)
create function public.participation_account_last4(p_number text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_number is null then null else right(replace(p_number, '-', ''), 4) end;
$$;

create function public.participation_admin_list_bank_accounts(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'bank_name', a.bank_name, 'account_number', a.account_number, 'holder_name', a.holder_name,
      'is_default', a.is_default, 'active', a.active, 'created_at', a.created_at, 'updated_at', a.updated_at,
      'open_campaigns', (select count(*) from public.campaigns c
                         where c.payment_account_id = a.id and c.recruitment_status in ('scheduled', 'open')))
    order by a.is_default desc, a.active desc, a.created_at, a.id), '[]'::jsonb)
  into v_items from public.participation_bank_accounts a;
  return public.participation_result(null, '입금 계좌 목록입니다.', null, false,
    jsonb_build_object('items', v_items, 'default_id', (select a.id from public.participation_bank_accounts a where a.is_default)));
end;
$$;

-- p_id가 비면 새로 만들고, 있으면 바꾼다. 기본으로 정하면 다른 기본은 풀린다.
create function public.participation_admin_save_bank_account(
  p_actor_id uuid,
  p_id uuid,
  p_bank_name text,
  p_account_number text,
  p_holder_name text,
  p_is_default boolean,
  p_active boolean,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_old public.participation_bank_accounts%rowtype;
  v_new public.participation_bank_accounts%rowtype;
  v_bank text := btrim(coalesce(p_bank_name, ''));
  v_number text := regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g');
  v_holder text := btrim(coalesce(p_holder_name, ''));
  v_reason text := nullif(btrim(p_reason), '');
  v_action text;
  v_audit bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 바꿀 수 있습니다.');
  end if;
  if v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '바꾸는 사유를 적어 주세요(500자까지).');
  end if;
  if char_length(v_bank) not between 1 and 40 or char_length(v_holder) not between 1 and 40 then
    return public.participation_result('INVALID_INPUT', '은행 이름과 예금주는 1~40자로 적어 주세요.');
  end if;
  if v_number !~ '^[0-9][0-9-]{4,38}[0-9]$' or v_number ~ '--' then
    return public.participation_result('INVALID_INPUT', '계좌번호는 숫자와 하이픈(-)으로 6~40자로 적어 주세요.');
  end if;
  if p_is_default is null or p_active is null then
    return public.participation_result('INVALID_INPUT', '기본 계좌 여부와 사용 여부를 정해 주세요.');
  end if;
  if p_is_default and not p_active then
    return public.participation_result('INVALID_INPUT', '기본 계좌는 사용 중이어야 합니다.');
  end if;

  if p_id is null then
    v_action := 'bank_account.create';
  else
    select * into v_old from public.participation_bank_accounts a where a.id = p_id for update;
    if not found then
      return public.participation_result('FORBIDDEN', '계좌를 찾을 수 없습니다.');
    end if;
    if v_old.bank_name = v_bank and v_old.account_number = v_number and v_old.holder_name = v_holder
       and v_old.is_default = p_is_default and v_old.active = p_active then
      return public.participation_result(null, '바뀐 내용이 없습니다.', null, true, jsonb_build_object('id', v_old.id));
    end if;
    if not p_active and exists (select 1 from public.campaigns c
                                where c.payment_account_id = p_id and c.recruitment_status in ('scheduled', 'open')) then
      return public.participation_result('CONFLICT', '이 계좌를 쓰는 진행 중 캠페인이 있습니다. 캠페인 계좌를 먼저 바꿔 주세요.', null, false,
        jsonb_build_object('id', p_id));
    end if;
    v_action := 'bank_account.change';
  end if;

  if p_is_default then
    update public.participation_bank_accounts a set is_default = false where a.is_default and a.id is distinct from p_id;
  end if;
  if p_id is null then
    insert into public.participation_bank_accounts (bank_name, account_number, holder_name, is_default, active)
    values (v_bank, v_number, v_holder, p_is_default, p_active) returning * into v_new;
  else
    update public.participation_bank_accounts a
    set bank_name = v_bank, account_number = v_number, holder_name = v_holder, is_default = p_is_default, active = p_active
    where a.id = p_id returning * into v_new;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', v_action, 'bank_account', v_new.id::text, v_reason, jsonb_build_object(
    'bank_name', v_new.bank_name, 'last4', public.participation_account_last4(v_new.account_number),
    'old_last4', public.participation_account_last4(v_old.account_number),
    'number_changed', v_old.id is not null and v_old.account_number <> v_new.account_number,
    'holder_changed', v_old.id is not null and v_old.holder_name <> v_new.holder_name,
    'is_default', v_new.is_default, 'active', v_new.active))
  returning id into v_audit;
  perform public.notification_enqueue('admin.bank_account_changed:' || v_audit, 'admin.bank_account_changed', null, null, null,
    jsonb_build_object('bank_account_id', v_new.id, 'action', v_action, 'bank_name', v_new.bank_name,
      'last4', public.participation_account_last4(v_new.account_number),
      'old_last4', public.participation_account_last4(v_old.account_number),
      'is_default', v_new.is_default, 'active', v_new.active));
  return public.participation_result(null,
    case when v_action = 'bank_account.create' then '입금 계좌를 만들었습니다.' else '입금 계좌를 바꿨습니다.' end,
    null, false, jsonb_build_object('id', v_new.id, 'is_default', v_new.is_default, 'active', v_new.active));
end;
$$;

-- 캠페인 계좌 정하기(p_account_id가 비면 사이트 기본 계좌를 쓴다)
create function public.participation_admin_set_campaign_account(p_actor_id uuid, p_campaign_id uuid, p_account_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_old uuid;
  v_reason text := nullif(btrim(p_reason), '');
  v_audit bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 바꿀 수 있습니다.');
  end if;
  if p_campaign_id is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '캠페인과 바꾸는 사유(500자까지)를 적어 주세요.');
  end if;
  select c.payment_account_id into v_old from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    return public.participation_result('FORBIDDEN', '캠페인을 찾을 수 없습니다.');
  end if;
  if p_account_id is not null and not exists (select 1 from public.participation_bank_accounts a where a.id = p_account_id and a.active) then
    return public.participation_result('INVALID_INPUT', '사용 중인 계좌만 고를 수 있습니다.');
  end if;
  if v_old is not distinct from p_account_id then
    return public.participation_result(null, '바뀐 내용이 없습니다.', null, true, jsonb_build_object('campaign_id', p_campaign_id));
  end if;
  update public.campaigns c set payment_account_id = p_account_id where c.id = p_campaign_id;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'campaign.payment_account', 'campaign', p_campaign_id::text, v_reason, jsonb_build_object(
    'old_last4', (select public.participation_account_last4(a.account_number) from public.participation_bank_accounts a where a.id = v_old),
    'last4', (select public.participation_account_last4(a.account_number) from public.participation_bank_accounts a where a.id = p_account_id),
    'uses_default', p_account_id is null))
  returning id into v_audit;
  perform public.notification_enqueue('admin.bank_account_changed:' || v_audit, 'admin.bank_account_changed', null, null, p_campaign_id,
    jsonb_build_object('action', 'campaign.payment_account', 'campaign_id', p_campaign_id, 'uses_default', p_account_id is null,
      'last4', (select public.participation_account_last4(a.account_number) from public.participation_bank_accounts a where a.id = p_account_id)));
  return public.participation_result(null, '캠페인 입금 계좌를 바꿨습니다.', null, false,
    jsonb_build_object('campaign_id', p_campaign_id, 'payment_account_id', p_account_id));
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 회원 본인 신청 목록·한 건
--   * p_user_id는 서버가 검증된 세션에서 꺼낸 회원 번호. 그 회원의 주문만(최근 200건, 최근 순).
--   * p_order_id를 주면 그 한 건만. 남의 주문·없는 주문은 구분하지 않고 FORBIDDEN '주문을 찾을 수 없습니다.'
--   * can_cancel·can_report_payment는 participation_cancel·participation_report_payment의 허용 조건과 같다.
--     display_status = 'expired': 진행 중 + 입금 전 + 기한 지남(정리 배치 전이라도 화면에는 만료로).
--   * payment_account: 진행 중이고 입금 전·입금 알림인 주문에만. 캠페인 계좌(비면 기본 계좌), 사용 중인 계좌만.
--   * 내부 열(inventory_released_at, 감사 기록, 관리자 메모·대사 참조)은 주지 않는다.
-- ---------------------------------------------------------------------
create function public.participation_member_orders(p_user_id uuid, p_order_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
  v_default uuid;
begin
  if p_user_id is null then
    return public.participation_result('INVALID_INPUT', '회원 정보가 비어 있습니다.');
  end if;
  select a.id into v_default from public.participation_bank_accounts a where a.is_default and a.active;

  with picked as (
    select o.*
    from public.orders o
    where o.user_id = p_user_id and (p_order_id is null or o.id = p_order_id)
    order by o.created_at desc, o.id desc
    limit 200
  ), rows as (
    select p.id, p.created_at, jsonb_build_object(
      'id', p.id,
      'campaign_id', p.campaign_id,
      'book_title', b.title,
      'book_format', p.book_format,
      'quantity', p.quantity,
      'unit_price_krw', p.unit_price_krw,
      'shipping_fee_krw', p.shipping_fee_krw,
      'discount_krw', p.discount_krw,
      'total_krw', p.total_krw,
      'order_status', p.order_status,
      'payment_status', p.payment_status,
      'refund_status', p.refund_status,
      'fulfillment_status', p.fulfillment_status,
      'display_status', case
        when p.order_status = 'active' and p.payment_status = 'unpaid'
             and p.expires_at is not null and p.expires_at <= now() then 'expired'
        else p.order_status end,
      'expires_at', p.expires_at,
      'payment_deadline_at', c.payment_deadline_at,
      'campaign_closes_at', c.closes_at,
      'recruitment_status', c.recruitment_status,
      'version', p.version,
      'created_at', p.created_at,
      'received_krw', public.participation_received_krw(p.id),
      'last_report', (
        select jsonb_build_object('status', pr.status, 'member_note', pr.member_note, 'created_at', pr.created_at)
        from public.payment_records pr where pr.order_id = p.id
        order by pr.created_at desc, pr.id desc limit 1),
      'refund', (
        select jsonb_build_object('amount_krw', r.amount_krw, 'status', r.status, 'processed_at', r.processed_at)
        from public.refunds r where r.order_id = p.id
        order by r.created_at desc, r.id desc limit 1),
      'payment_account', case
        when p.order_status = 'active' and p.payment_status in ('unpaid', 'reported')
             and not (p.payment_status = 'unpaid' and p.expires_at is not null and p.expires_at <= now()) then (
          select jsonb_build_object('bank_name', a.bank_name, 'account_number', a.account_number, 'holder_name', a.holder_name)
          from public.participation_bank_accounts a
          where a.id = coalesce(c.payment_account_id, v_default) and a.active)
        end,
      -- participation_cancel: 진행 중 주문만(입금 전이면 바로 취소, 그 밖은 취소 요청)
      'can_cancel', p.order_status = 'active',
      -- participation_report_payment: 진행 중 + 입금 전 + 기한 안
      'can_report_payment', p.order_status = 'active' and p.payment_status = 'unpaid'
        and (p.expires_at is null or p.expires_at > now())
    ) as j
    from picked p
    join public.campaigns c on c.id = p.campaign_id
    join public.books b on b.id = c.book_id
  )
  select coalesce(jsonb_agg(r.j order by r.created_at desc, r.id desc), '[]'::jsonb) into v_items from rows r;

  if p_order_id is not null and jsonb_array_length(v_items) = 0 then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  return public.participation_result(null, '신청 목록입니다.', null, false,
    jsonb_build_object('items', v_items, 'count', jsonb_array_length(v_items)));
end;
$$;

-- ---------------------------------------------------------------------
-- 권한: 서버(service_role)만 실행. 내부 도움 함수는 아무도.
-- ---------------------------------------------------------------------
revoke all on function public.participation_live_enabled() from public, anon, authenticated;
revoke all on function public.participation_admin_get_live_switch(uuid) from public, anon, authenticated;
revoke all on function public.participation_admin_set_live_switch(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.participation_account_last4(text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_list_bank_accounts(uuid) from public, anon, authenticated;
revoke all on function public.participation_admin_save_bank_account(uuid, uuid, text, text, text, boolean, boolean, text) from public, anon, authenticated;
revoke all on function public.participation_admin_set_campaign_account(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.participation_member_orders(uuid, uuid) from public, anon, authenticated;
grant execute on function public.participation_live_enabled() to service_role;
grant execute on function public.participation_admin_get_live_switch(uuid) to service_role;
grant execute on function public.participation_admin_set_live_switch(uuid, boolean, text) to service_role;
grant execute on function public.participation_admin_list_bank_accounts(uuid) to service_role;
grant execute on function public.participation_admin_save_bank_account(uuid, uuid, text, text, text, boolean, boolean, text) to service_role;
grant execute on function public.participation_admin_set_campaign_account(uuid, uuid, uuid, text) to service_role;
grant execute on function public.participation_member_orders(uuid, uuid) to service_role;
-- <<<<< 20261209200000_participation_member_ready.sql 끝

commit;
