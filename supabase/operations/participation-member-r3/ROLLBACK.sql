-- R3 ROLLBACK: 새 객체 삭제 + 신청·취소·반려·회원 목록 함수를 옛 판(R2까지)으로. **회원이 적은 환불 계좌·반려 문장은 지워짐**(감사 기록은 남음).
-- 새 종류 알림(admin.refund_account_submitted)이 이미 쌓였으면 알림 종류 목록은 넓힌 채로 두고 NOTICE(대기열은 지울 수 없음).
begin;
do $guard$
begin
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_apply(uuid, uuid, integer, text, text)')) is distinct from 'c631a968dcb4aeb1451e064a7d5e0907'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_cancel(uuid, uuid, integer, text)')) is distinct from '4bb266745e020ee70d477325acbb19e0'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_reject_report(uuid, uuid, integer, text, text)')) is distinct from '12a273c0ad16bc0e699d83316b75f97f'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_member_orders(uuid, uuid)')) is distinct from '8a3118479a34b4a7f49a2557f6808839' then
    raise exception 'R3 ROLLBACK 멈춤: 적용한 R3 판이 아닙니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

drop trigger participation_refund_account_clear on public.refunds;
drop function public.participation_refund_account_clear();
drop function public.participation_admin_get_refund_account(uuid, uuid);
drop function public.participation_member_set_refund_account(uuid, uuid, integer, integer, text, text, text);
drop table public.participation_refund_accounts;
drop function public.participation_admin_reject_report(uuid, uuid, integer, text, text);
create or replace function public.participation_admin_reject_report(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_reason text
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
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '반려 사유(1~500자)가 필요합니다.');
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

  update public.payment_records pr set status = 'rejected'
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
          jsonb_build_object('order_status', v_order.order_status));
  return public.participation_result(null,
    case when v_order.order_status = 'cancelled' then '입금 내역이 없어 취소 요청대로 취소했습니다.'
         else '입금 내역이 없어 확인 요청을 반려했습니다.' end, v_order);
end;
$$;
revoke all on function public.participation_admin_reject_report(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.participation_admin_reject_report(uuid, uuid, integer, text) to service_role;
alter table public.payment_records drop column member_message;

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
      format('1인 최대 %s개까지 신청할 수 있습니다.', v_campaign.per_user_limit),
      null, false, jsonb_build_object('per_user_limit', v_campaign.per_user_limit, 'user_active_qty', v_user_qty));
  end if;

  if v_campaign.max_qty is not null then
    select coalesce(sum(o.quantity), 0) into v_reserved
    from public.orders o
    where o.campaign_id = p_campaign_id and o.order_status in ('active', 'cancellation_requested', 'completed');
    v_remaining := greatest(0, v_campaign.max_qty - v_reserved);
    if p_quantity > v_remaining then
      return public.participation_result('SOLD_OUT',
        case when v_remaining = 0 then '남은 수량이 없습니다.' else format('남은 수량은 %s개입니다.', v_remaining) end,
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

do $kinds$
begin
  if exists (select 1 from public.notification_outbox where kind = 'admin.refund_account_submitted') then
    raise notice 'R3 ROLLBACK: admin.refund_account_submitted 알림이 있어 알림 종류 목록은 넓힌 채로 둡니다.';
  else
    alter table public.notification_outbox drop constraint notification_outbox_kind_check;
    alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in ('member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected', 'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed', 'member.refund_rejected', 'member.goal_reached', 'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached', 'admin.campaign_cancelled', 'admin.bank_account_changed', 'admin.live_switch_changed'));
  end if;
end;
$kinds$;
commit;
