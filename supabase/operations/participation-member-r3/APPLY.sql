-- R3 APPLY: migration 20261209210000_participation_member_r3.sql 바이트 그대로를 한 트랜잭션으로. 자체 멈춤 조건은 migration 머리.
begin;
-- =====================================================================
-- BE-MEMBER-PARTICIPATION R3 (Claude-backend, 2026-12-09)
-- 지시: Claude-master msg_fc3341331459(Design 시안의 서버 몫 3가지), msg_476afad02793(주인님 결정 11항 회원 환불 계좌)
-- 앞 조건: 20261209200000_participation_member_ready.sql(R2) 적용됨.
--
-- 1. 신청 거절 문장 단위 "개" → "권"(participation_apply 문장 두 곳만).
-- 2. 회원 취소: 책을 보낸 뒤(shipped·delivered·released)는 거절(관리자 취소와 같은 조건). 회원 목록 can_cancel도 같게.
-- 3. 입금 반려: 관리자가 회원에게 보일 문장(선택, 300자)을 따로 적음 → payment_records.member_message.
--    감사 기록의 반려 사유는 내부용 그대로. 함수는 인자 하나 늘림(기본값 null이라 기존 4개 인자 호출도 그대로 동작).
-- 4. 회원 환불 계좌(결정 11항): 환불이 접수된 주문에만 회원이 적음. 서버가 AES-256-GCM(DISTRIBUTION_TOKEN_KEY 키링)으로
--    암호화한 봉투만 저장(DB는 원문을 모름). 관리자만 봉투를 받아 서버에서 풂(볼 때마다 감사). 환불이 완료되면 트리거가 지움.
--    감사·알림에는 계좌 원문 없음. 송금을 시작한(processing) 뒤에는 바꿀 수 없음(처음 적기는 가능).
-- =====================================================================

do $guard$
declare
  v_kinds text[];
begin
  if to_regclass('public.participation_live_switch') is null
     or to_regprocedure('public.participation_member_orders(uuid, uuid)') is null then
    raise exception 'R3 멈춤: 회원 준비(R2, 20261209200000) migration이 먼저 적용돼야 합니다.' using errcode = 'check_violation';
  end if;
  if to_regclass('public.participation_refund_accounts') is not null
     or to_regprocedure('public.participation_admin_reject_report(uuid, uuid, integer, text, text)') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payment_records' and column_name = 'member_message') then
    raise exception 'R3 멈춤: 새 객체가 이미 있습니다.' using errcode = 'check_violation';
  end if;
  -- 바꿀 함수가 예상한 판인지(운영은 CRLF일 수 있어 줄끝을 맞춘 뒤 비교)
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_apply(uuid, uuid, integer, text, text)')) is distinct from '96c1c1c668c03ddac63d0373f6f96596'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_cancel(uuid, uuid, integer, text)')) is distinct from '89f7e0cd7fcfc1b2a955cbf89e06f08b'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_reject_report(uuid, uuid, integer, text)')) is distinct from '9210d013cd5d9d2ffafa26f1eddb650b'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_member_orders(uuid, uuid)')) is distinct from '8c0cb541ed0909a0db5242ce8f808363' then
    raise exception 'R3 멈춤: 바꿀 함수(신청·취소·반려·회원 목록)가 예상한 판이 아닙니다.' using errcode = 'check_violation';
  end if;
  select array_agg(m[1] order by m[1] collate "C") into v_kinds
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.notification_outbox'::regclass and c.conname = 'notification_outbox_kind_check';
  -- 18개: 새 종류 알림이 쌓인 뒤 ROLLBACK한 상태(다시 적용 가능, 넓히기는 지우고 다시 만듦)
  if v_kinds is distinct from array['admin.bank_account_changed', 'admin.campaign_cancelled', 'admin.cancellation_requested', 'admin.goal_reached', 'admin.live_switch_changed', 'admin.payment_mismatch', 'admin.payment_reported', 'member.goal_reached', 'member.order_applied', 'member.order_cancelled', 'member.order_expired', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.payment_verified', 'member.refund_completed', 'member.refund_rejected', 'member.refund_requested']::text[] and v_kinds is distinct from array['admin.bank_account_changed', 'admin.campaign_cancelled', 'admin.cancellation_requested', 'admin.goal_reached', 'admin.live_switch_changed', 'admin.payment_mismatch', 'admin.payment_reported', 'admin.refund_account_submitted', 'member.goal_reached', 'member.order_applied', 'member.order_cancelled', 'member.order_expired', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.payment_verified', 'member.refund_completed', 'member.refund_rejected', 'member.refund_requested']::text[] then
    raise exception 'R3 멈춤: 알림 종류 목록이 예상(R2 17개)과 다릅니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 0. 알림 종류 하나 추가(관리자: 회원이 환불 계좌를 적음)
-- ---------------------------------------------------------------------
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in ('member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed', 'member.refund_rejected', 'member.goal_reached', 'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached', 'admin.campaign_cancelled', 'admin.bank_account_changed', 'admin.live_switch_changed', 'admin.refund_account_submitted'));

-- ---------------------------------------------------------------------
-- 1. 신청 거절 문장 단위 "권"
-- ---------------------------------------------------------------------
create or replace function public.participation_apply(
  p_user_id uuid,
  p_campaign_id uuid,
  p_quantity integer,
  p_idempotency_key text,
  p_policy_version text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_policy public.participation_policy%rowtype;
  v_campaign public.campaigns%rowtype;
  v_existing public.orders%rowtype;
  v_order public.orders%rowtype;
  v_format text;
  v_user_qty bigint;
  v_reserved bigint;
  v_remaining bigint;
  v_shipping bigint;
  v_subtotal numeric;
  v_total numeric;
begin
  if p_user_id is null or p_campaign_id is null then
    return public.participation_result('INVALID_INPUT', '신청 정보가 비어 있습니다.');
  end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    return public.participation_result('INVALID_INPUT', '요청 번호 형식이 올바르지 않습니다.');
  end if;
  if p_quantity is null or p_quantity <= 0 then
    return public.participation_result('INVALID_QUANTITY', '수량은 1 이상의 정수여야 합니다.');
  end if;

  -- 멱등(빠른 길). 잠금 뒤에 한 번 더 본다.
  select * into v_existing from public.orders o
  where o.user_id = p_user_id and o.idempotency_key = p_idempotency_key;
  if found then
    return public.participation_apply_replay(v_existing, p_campaign_id, p_quantity);
  end if;

  -- 회원 자격: 활성(일반 회원 자동 활성) 또는 승인.
  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.approval_status in ('active', 'approved')
  ) then
    return public.participation_result('FORBIDDEN', '참여할 수 있는 회원 상태가 아닙니다.');
  end if;

  -- 잠금 1: 캠페인
  select * into v_campaign from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    return public.participation_result('NOT_OPEN', '캠페인을 찾을 수 없습니다.');
  end if;

  -- 만료 시각이 지난 예약을 먼저 정리한다(캠페인 잠금 아래, 배치와 같은 규칙). 신청이 거절돼도 정리는 남는다.
  perform public.participation_expire_campaign(p_campaign_id);

  -- 잠금을 기다리는 동안 같은 키 신청이 먼저 끝났을 수 있다.
  select * into v_existing from public.orders o
  where o.user_id = p_user_id and o.idempotency_key = p_idempotency_key;
  if found then
    return public.participation_apply_replay(v_existing, p_campaign_id, p_quantity);
  end if;

  -- 정책(빈 값 = 미확정이면 받지 않음)
  select * into v_policy from public.participation_policy pp where pp.id;
  if not found
     or v_policy.policy_version is null or v_policy.payment_method is null or v_policy.fee_rate_bp is null
     or v_policy.fee_payer is null or v_policy.payment_order is null or v_policy.shortfall_action is null
     or v_campaign.goal_basis is null or v_campaign.per_user_limit is null
     or v_campaign.reservation_ttl is null or v_campaign.payment_deadline_at is null then
    return public.participation_result('POLICY_PENDING', '참여 정책이 아직 정해지지 않았습니다.');
  end if;
  if v_policy.fee_payer = 'buyer' and v_policy.fee_rate_bp > 0 then
    return public.participation_result('POLICY_PENDING', '구매자 수수료 계산이 아직 준비되지 않았습니다.');
  end if;
  if p_policy_version is distinct from v_policy.policy_version then
    return public.participation_result('CONFLICT', '참여 정책이 바뀌었습니다. 새 안내를 확인한 뒤 다시 신청해 주세요.',
      null, false, jsonb_build_object('policy_version', v_policy.policy_version));
  end if;

  -- 모집(TS checkOpenForApplication과 같은 순서, 서버 시간 기준 opens_at <= now < closes_at)
  if v_campaign.channel <> 'direct' then
    return public.participation_result('NOT_OPEN', '외부 펀딩 캠페인은 이 사이트에서 신청하지 않습니다.');
  end if;
  if v_campaign.review_status <> 'approved' then
    return public.participation_result('NOT_OPEN', '승인되지 않은 캠페인입니다.');
  end if;
  if v_campaign.recruitment_status in ('closed', 'cancelled') then
    return public.participation_result('NOT_OPEN', '모집이 끝난 캠페인입니다.');
  end if;
  if v_campaign.opens_at is null or v_campaign.closes_at is null or v_campaign.unit_price_krw is null then
    return public.participation_result('NOT_OPEN', '캠페인 일정이나 가격이 준비되지 않았습니다.');
  end if;
  if v_now < v_campaign.opens_at then
    return public.participation_result('NOT_OPEN', '아직 신청 기간이 아닙니다.');
  end if;
  if v_now >= v_campaign.closes_at then
    return public.participation_result('NOT_OPEN', '신청 기간이 끝났습니다.');
  end if;
  if v_now >= v_campaign.payment_deadline_at then
    return public.participation_result('NOT_OPEN', '입금 기한이 지나 신청을 받지 않습니다.');
  end if;

  -- 공개된 책·프로젝트의 캠페인만(공개 읽기 정책과 같은 조건)
  select b.format into v_format
  from public.books b
  join public.projects pr on pr.id = b.project_id
  where b.id = v_campaign.book_id and b.publication_status = 'published' and pr.publication_status = 'published';
  if not found then
    return public.participation_result('NOT_OPEN', '공개되지 않은 책입니다.');
  end if;

  -- 수량: 1인 상한 → 재고(캠페인 잠금 아래에서 센다. 점유 = 진행·취소 요청·완료)
  select coalesce(sum(o.quantity), 0) into v_user_qty
  from public.orders o
  where o.campaign_id = p_campaign_id and o.user_id = p_user_id
    and o.order_status in ('active', 'cancellation_requested', 'completed');
  if v_user_qty + p_quantity > v_campaign.per_user_limit then
    return public.participation_result('INVALID_QUANTITY',
      format('1인 최대 %s권까지 신청할 수 있습니다.', v_campaign.per_user_limit),
      null, false, jsonb_build_object('per_user_limit', v_campaign.per_user_limit, 'user_active_qty', v_user_qty));
  end if;

  if v_campaign.max_qty is not null then
    select coalesce(sum(o.quantity), 0) into v_reserved
    from public.orders o
    where o.campaign_id = p_campaign_id and o.order_status in ('active', 'cancellation_requested', 'completed');
    v_remaining := greatest(0, v_campaign.max_qty - v_reserved);
    if p_quantity > v_remaining then
      return public.participation_result('SOLD_OUT',
        case when v_remaining = 0 then '남은 수량이 없습니다.' else format('남은 수량은 %s권입니다.', v_remaining) end,
        null, false, jsonb_build_object('remaining', v_remaining));
    end if;
  end if;

  -- 금액(money.ts computeOrderAmount와 같은 규칙, 할인 0, 안전 상한 1억 원)
  v_shipping := case when v_format = 'ebook' then 0 else v_campaign.shipping_fee_krw end;
  v_subtotal := v_campaign.unit_price_krw::numeric * p_quantity;
  v_total := v_subtotal + v_shipping;
  if v_subtotal > 100000000 or v_total > 100000000 then
    return public.participation_result('INVALID_AMOUNT', '주문 금액이 허용 범위를 넘습니다.');
  end if;

  begin
    insert into public.orders (
      campaign_id, user_id, book_format, quantity, unit_price_krw, subtotal_krw, shipping_fee_krw,
      discount_krw, total_krw, idempotency_key, policy_version, expires_at
    ) values (
      p_campaign_id, p_user_id, v_format, p_quantity, v_campaign.unit_price_krw, v_subtotal::bigint, v_shipping,
      0, v_total::bigint, p_idempotency_key, v_policy.policy_version,
      -- 예약 만료는 입금 기한을 넘지 않는다.
      least(v_now + v_campaign.reservation_ttl, v_campaign.payment_deadline_at)
    )
    returning * into v_order;
  exception when unique_violation then
    -- 같은 키를 다른 캠페인 신청이 동시에 쓴 경우(다른 캠페인 잠금이라 위 재확인을 지나침)
    select * into v_existing from public.orders o
    where o.user_id = p_user_id and o.idempotency_key = p_idempotency_key;
    return public.participation_apply_replay(v_existing, p_campaign_id, p_quantity);
  end;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_user_id, 'member', 'participation.apply', 'order', v_order.id::text,
          jsonb_build_object('campaign_id', p_campaign_id, 'quantity', p_quantity, 'policy_version', v_policy.policy_version));

  return public.participation_result(null, '신청을 받았습니다.', v_order);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. 회원 취소: 보낸 뒤 거절
-- ---------------------------------------------------------------------
create or replace function public.participation_cancel(
  p_user_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_reason text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_campaign_id uuid;
  v_order public.orders%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if p_user_id is null or p_order_id is null or p_expected_version is null then
    return public.participation_result('INVALID_INPUT', '취소 정보가 비어 있습니다.');
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '취소 사유는 500자까지 쓸 수 있습니다.');
  end if;

  -- 남의 주문은 있는지조차 알리지 않는다.
  select o.campaign_id into v_campaign_id from public.orders o where o.id = p_order_id and o.user_id = p_user_id;
  if not found then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;

  -- 잠금 순서: 캠페인 → 주문
  perform 1 from public.campaigns c where c.id = v_campaign_id for update;
  select * into v_order from public.orders o where o.id = p_order_id for update;

  -- 같은 취소를 다시 보낸 경우(응답을 못 받고 재시도): 지금 상태를 그대로 돌려준다.
  if v_order.order_status = 'cancelled'
     or (v_order.order_status = 'cancellation_requested' and v_order.payment_status <> 'unpaid') then
    return public.participation_result(null, '이미 처리된 취소입니다.', v_order, true);
  end if;

  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  if v_order.order_status <> 'active' then
    return public.participation_result('INVALID_TRANSITION', '진행 중인 주문만 취소할 수 있습니다.', v_order);
  end if;
  -- R3: 관리자 취소(cancel_core)와 같은 조건. 보낸 뒤에는 회원 취소 요청도 받지 않는다(처리할 길이 없어지므로).
  if v_order.fulfillment_status in ('shipped', 'delivered', 'released') then
    return public.participation_result('INVALID_TRANSITION', '책을 보낸 뒤에는 취소할 수 없습니다. 받으신 뒤 문의해 주세요.', v_order);
  end if;

  if v_order.payment_status = 'unpaid' then
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now()
    where o.id = p_order_id
    returning * into v_order;
  else
    -- 입금 확인 요청·대사 중·확인됨: 관리자 확인과 환불 절차(F04)로 넘긴다. 재고는 아직 점유.
    update public.orders o
    set order_status = 'cancellation_requested'
    where o.id = p_order_id
    returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_user_id, 'member',
          case when v_order.order_status = 'cancelled' then 'participation.cancel' else 'participation.cancel_request' end,
          'order', p_order_id::text, v_reason,
          jsonb_build_object('payment_status', v_order.payment_status));

  return public.participation_result(null,
    case when v_order.order_status = 'cancelled' then '취소했습니다.' else '취소 요청을 받았습니다. 확인 뒤 안내합니다.' end,
    v_order);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 입금 반려 문장(회원용)
-- ---------------------------------------------------------------------
alter table public.payment_records add column member_message text
  check (member_message is null or (char_length(member_message) between 1 and 300 and member_message = btrim(member_message)));

drop function public.participation_admin_reject_report(uuid, uuid, integer, text);
create or replace function public.participation_admin_reject_report(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_reason text,
  p_member_message text default null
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
  v_member text := nullif(btrim(p_member_message), '');
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '반려 사유(1~500자)가 필요합니다.');
  end if;
  if v_member is not null and char_length(v_member) > 300 then
    return public.participation_result('INVALID_INPUT', '회원에게 보일 문장은 300자까지 쓸 수 있습니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  if v_order.payment_status <> 'reported' then
    return public.participation_result('INVALID_TRANSITION', '입금 확인 요청 상태가 아닙니다.', v_order);
  end if;

  update public.payment_records pr set status = 'rejected', member_message = v_member
  where pr.order_id = p_order_id and pr.status = 'reported';

  if v_order.order_status = 'cancellation_requested' then
    -- 회원이 이미 취소를 원했고 받은 돈이 없다: 되돌리지 않고 바로 취소(재고 복원 1회).
    update public.orders o
    set payment_status = 'unpaid', order_status = 'cancelled', inventory_released_at = now()
    where o.id = p_order_id
    returning * into v_order;
  else
    update public.orders o set payment_status = 'unpaid' where o.id = p_order_id returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'payment.report_rejected', 'order', p_order_id::text, v_reason,
          jsonb_build_object('order_status', v_order.order_status, 'member_message_set', v_member is not null));
  return public.participation_result(null,
    case when v_order.order_status = 'cancelled' then '입금 내역이 없어 취소 요청대로 취소했습니다.'
         else '입금 내역이 없어 확인 요청을 반려했습니다.' end, v_order);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 회원 환불 계좌(암호문 봉투만)
-- ---------------------------------------------------------------------
create table public.participation_refund_accounts (
  order_id uuid primary key references public.orders (id) on delete restrict,
  key_version integer not null check (key_version between 1 and 32767),
  aad_version smallint not null check (aad_version = 1),
  ciphertext text not null check (char_length(ciphertext) between 16 and 1024 and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'),
  nonce text not null check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  tag text not null check (tag ~ '^[A-Za-z0-9+/]{22}==$'),
  submitted_at timestamptz not null default now()
);
alter table public.participation_refund_accounts enable row level security;
revoke all on table public.participation_refund_accounts from public, anon, authenticated, service_role;

-- 회원이 적기(서버가 암호화한 봉투를 넘김). p_user_id는 서버가 검증된 세션에서 꺼낸 번호.
create function public.participation_member_set_refund_account(
  p_user_id uuid,
  p_order_id uuid,
  p_key_version integer,
  p_aad_version integer,
  p_ciphertext text,
  p_nonce text,
  p_tag text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_refund_status text;
  v_first boolean;
  v_audit bigint;
  v_at timestamptz;
begin
  if p_user_id is null or p_order_id is null then
    return public.participation_result('INVALID_INPUT', '계좌 정보가 비어 있습니다.');
  end if;
  if p_key_version is null or p_key_version not between 1 and 32767 or p_aad_version is distinct from 1
     or p_ciphertext is null or char_length(p_ciphertext) not between 16 and 1024 or p_ciphertext !~ '^[A-Za-z0-9+/]+={0,2}$'
     or p_nonce is null or p_nonce !~ '^[A-Za-z0-9+/]{16}$' or p_tag is null or p_tag !~ '^[A-Za-z0-9+/]{22}==$' then
    return public.participation_result('INVALID_INPUT', '계좌 정보를 저장할 수 없습니다.');
  end if;

  select * into v_order from public.orders o where o.id = p_order_id and o.user_id = p_user_id for update;
  if not found then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  select r.status into v_refund_status from public.refunds r
  where r.order_id = p_order_id and r.status in ('requested', 'processing')
  order by r.created_at desc, r.id desc limit 1;
  if v_refund_status is null then
    return public.participation_result('INVALID_TRANSITION', '환불이 접수된 주문만 환불 계좌를 적을 수 있습니다.', v_order);
  end if;
  v_first := not exists (select 1 from public.participation_refund_accounts a where a.order_id = p_order_id);
  if not v_first and v_refund_status = 'processing' then
    return public.participation_result('CONFLICT', '환불 송금을 시작해 계좌를 바꿀 수 없습니다. 문의해 주세요.', v_order);
  end if;

  insert into public.participation_refund_accounts as a (order_id, key_version, aad_version, ciphertext, nonce, tag)
  values (p_order_id, p_key_version, p_aad_version, p_ciphertext, p_nonce, p_tag)
  on conflict (order_id) do update
    set key_version = excluded.key_version, aad_version = excluded.aad_version, ciphertext = excluded.ciphertext,
        nonce = excluded.nonce, tag = excluded.tag, submitted_at = now()
  returning a.submitted_at into v_at;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_user_id, 'member', 'participation.refund_account_submit', 'order', p_order_id::text, null,
          jsonb_build_object('first', v_first, 'refund_status', v_refund_status))
  returning id into v_audit;
  perform public.notification_enqueue('admin.refund_account_submitted:' || v_audit, 'admin.refund_account_submitted', null,
    p_order_id, v_order.campaign_id, jsonb_build_object('order_id', p_order_id, 'first', v_first));

  return public.participation_result(null,
    case when v_first then '환불 받을 계좌를 받았습니다.' else '환불 받을 계좌를 바꿨습니다.' end,
    v_order, false, jsonb_build_object('submitted_at', v_at));
end;
$$;

-- 관리자가 보기: 봉투를 돌려주고 서버가 풂. 볼 때마다 감사(원문 없음).
create function public.participation_admin_get_refund_account(p_actor_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_a public.participation_refund_accounts%rowtype;
  v_refund_status text;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  if p_order_id is null or not exists (select 1 from public.orders o where o.id = p_order_id) then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  select r.status into v_refund_status from public.refunds r
  where r.order_id = p_order_id order by r.created_at desc, r.id desc limit 1;
  select * into v_a from public.participation_refund_accounts a where a.order_id = p_order_id;
  if not found then
    return public.participation_result(null, '회원이 아직 환불 계좌를 적지 않았습니다.', null, false,
      jsonb_build_object('submitted', false, 'refund_status', v_refund_status));
  end if;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'participation.refund_account_view', 'order', p_order_id::text, null,
          jsonb_build_object('refund_status', v_refund_status));
  return public.participation_result(null, '환불 계좌입니다.', null, false, jsonb_build_object(
    'submitted', true, 'submitted_at', v_a.submitted_at, 'refund_status', v_refund_status,
    'envelope', jsonb_build_object('key_version', v_a.key_version, 'aad_version', v_a.aad_version,
      'ciphertext', v_a.ciphertext, 'nonce', v_a.nonce, 'tag', v_a.tag)));
end;
$$;

-- 환불 완료(송금 끝)면 계좌 글을 지움(어느 경로로 완료돼도).
create function public.participation_refund_account_clear()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    delete from public.participation_refund_accounts a where a.order_id = new.order_id;
  end if;
  return new;
end;
$$;

create trigger participation_refund_account_clear after update of status on public.refunds
  for each row execute function public.participation_refund_account_clear();

-- ---------------------------------------------------------------------
-- 5. 회원 목록(R2 판 + 취소 조건·반려 문장·환불 계좌 상태)
-- ---------------------------------------------------------------------
create or replace function public.participation_member_orders(p_user_id uuid, p_order_id uuid default null)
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
        select jsonb_build_object('status', pr.status, 'member_note', pr.member_note, 'created_at', pr.created_at,
          'member_message', case when pr.status = 'rejected' then pr.member_message end)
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
      -- participation_cancel: 진행 중 주문만(입금 전이면 바로 취소, 그 밖은 취소 요청), 보낸 뒤는 안 됨(R3)
      'can_cancel', p.order_status = 'active' and p.fulfillment_status not in ('shipped', 'delivered', 'released'),
      -- R3 환불 계좌: 원문은 절대 주지 않음. 접수된 환불이 있을 때만 객체
      'refund_account', (
        select jsonb_build_object(
          'submitted', ra.order_id is not null,
          'submitted_at', ra.submitted_at,
          'can_submit', r.status = 'requested' or (r.status = 'processing' and ra.order_id is null))
        from public.refunds r
        left join public.participation_refund_accounts ra on ra.order_id = p.id
        where r.order_id = p.id and r.status in ('requested', 'processing')
        order by r.created_at desc, r.id desc limit 1),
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
-- 권한: 서버(service_role)만. 트리거 함수는 아무도.
-- ---------------------------------------------------------------------
revoke all on function public.participation_admin_reject_report(uuid, uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.participation_member_set_refund_account(uuid, uuid, integer, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.participation_admin_get_refund_account(uuid, uuid) from public, anon, authenticated;
revoke all on function public.participation_refund_account_clear() from public, anon, authenticated, service_role;
grant execute on function public.participation_admin_reject_report(uuid, uuid, integer, text, text) to service_role;
grant execute on function public.participation_member_set_refund_account(uuid, uuid, integer, integer, text, text, text) to service_role;
grant execute on function public.participation_admin_get_refund_account(uuid, uuid) to service_role;
commit;
