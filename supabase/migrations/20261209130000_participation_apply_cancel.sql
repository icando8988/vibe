-- =====================================================================
-- F03 참여·취소·수량 서버 함수 (BE-F03-JOIN-CANCEL-QTY-ON-0B74901F)
-- 2026-12-09 · Claude-backend · 배정 msg_9a19aedf0254(Claude-master, 주인님 3·4·5 승인)
-- 근거: results/DEV-001-CC-ENG-01.md 'DEV-005' 항목(잠금 순서, 멱등키, expected version, 재고 복원 1회),
--       src/lib/domain/order-states.ts · campaign.ts · money.ts(같은 규칙을 DB에서 잠금과 함께 집행).
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인.
--
-- 실거래 길 없음(세 겹)
--   1. 앱: TRANSACTIONS_ENABLED(코드 상수 false)라 /api/participations와 서버 모듈이 이 함수를 부르지 않는다.
--   2. 권한: 아래 함수 EXECUTE는 service_role에만 준다. anon/authenticated는 RPC로 부를 수 없다.
--   3. 정책: participation_policy 한 줄과 캠페인 정책 열이 비어 있으면(= 주인님 미확정) 신청 함수가
--      POLICY_PENDING으로 거절한다. 이 migration은 정책 값을 하나도 채우지 않는다.
--
-- 정책 값을 고르지 않는다(빈 값 = 미확정)
--   DEC-002: payment_method(수납 방식), fee_rate_bp(수수료, 1000 = 10%), fee_payer(수수료를 누가 내나)
--   DEC-003: payment_order(입금 순서), shortfall_action(목표 미달 처리)
--            캠페인 열 goal_basis(목표 기준), per_user_limit(1인 상한), reservation_ttl(예약 만료),
--            payment_deadline_at(입금 기한) — 기존 열 그대로, 비어 있으면 신청을 받지 않는다.
--   구매자 수수료(fee_payer = 'buyer' 이고 fee_rate_bp > 0)는 금액 계산이 아직 없어 POLICY_PENDING으로 거절한다.
--
-- 잠금 순서: 캠페인 → 주문 (입금·환불·재고 원장은 F04 이후). 재고와 1인 상한은 캠페인 행 잠금 아래에서 다시 센다.
-- 멱등: (user_id, idempotency_key) 유일(기존 제약). 같은 키 + 같은 입력 = 처음 결과 되돌림(replay),
--       같은 키 + 다른 입력 = CONFLICT.
-- 동시성: 취소는 화면이 본 version(p_expected_version)과 지금 version이 다르면 CONFLICT.
-- 재고 복원 1회: 취소·만료 때 inventory_released_at을 한 번만 채운다(기존 orders_guard 트리거가 두 번째를 막음).
-- 수량 바꾸기: 주문 금액·수량은 신청 시점 스냅샷이라 바꾸지 않는다(orders_guard). 바꾸려면 취소 뒤 다시 신청.
--
-- 만료 먼저 정리(R2): 만료 시각이 지났지만 배치가 아직 안 돈 예약이 재고를 잡아 다른 회원이 SOLD_OUT 되지 않게,
--   신청 함수가 캠페인 잠금을 잡은 바로 뒤 그 캠페인의 만료 대상을 먼저 expired로 정리한다(잠금 순서 캠페인 → 주문 그대로).
--   "셀 때만 빼기"를 고르지 않은 이유: 그 주문은 active로 남아 회원이 입금 확인 요청을 하면 다시 재고를 잡아
--   최대 수량을 넘길 수 있다. 먼저 정리하면 상태가 종료로 굳고 재고 복원·감사 기록이 한 번씩 남는다.
--   경계: expires_at <= now()이면 만료(배치와 같은 기준).
-- orders 권한(R2): service_role의 DELETE·TRUNCATE만 회수한다(감사 없이 재고가 되돌아가는 길 막기).
--   UPDATE·INSERT·SELECT는 그대로 둔다(기존 grants-invariants가 service_role 직접 갱신으로 트리거를 확인). 앱 코드 사용 0.
--
-- 되돌리기: 아래 함수 일곱 개(도움 함수 셋 포함)와 participation_policy 표를 지우고,
--   orders에 service_role DELETE·TRUNCATE를 다시 준다.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. 사이트 공통 참여 정책(한 줄). 모든 값 null = 미확정.
-- ---------------------------------------------------------------------
create table public.participation_policy (
  id boolean primary key default true check (id),
  -- 회원이 신청 때 동의하는 정책 버전. 신청 함수는 이 값과 같은 버전을 받아야 한다.
  policy_version text check (policy_version is null or policy_version ~ '^[A-Za-z0-9._-]{1,64}$'),
  -- DEC-002 수납 방식: 무통장 입금 뒤 관리자 수동 확인 / 결제 대행(PG)
  payment_method text check (payment_method is null or payment_method in ('manual_bank_transfer', 'pg')),
  -- DEC-002 수수료(만분율). 1000 = 10%
  fee_rate_bp integer check (fee_rate_bp is null or fee_rate_bp between 0 and 10000),
  -- DEC-002 수수료를 누가 내나: 판매자 정산에서 뗌 / 구매자 금액에 더함
  fee_payer text check (fee_payer is null or fee_payer in ('seller', 'buyer')),
  -- DEC-003 입금 순서: 신청(수량 잡기) 뒤 입금 / 입금 뒤 신청 확정
  payment_order text check (payment_order is null or payment_order in ('apply_then_pay', 'pay_then_apply')),
  -- DEC-003 목표 미달 처리: 전액 환불 / 그대로 제작 / 한 번 연장
  shortfall_action text check (shortfall_action is null or shortfall_action in ('refund_all', 'proceed', 'extend_once')),
  -- 결정 기록 위치(예: 결정 문서 이름). 비밀값 금지.
  decision_ref text check (decision_ref is null or char_length(decision_ref) <= 200),
  updated_at timestamptz not null default now()
);
create trigger participation_policy_updated_at before update on public.participation_policy
  for each row execute function public.set_updated_at();
insert into public.participation_policy (id) values (true);

alter table public.participation_policy enable row level security;
revoke all on table public.participation_policy from public, anon, authenticated;
-- 정책 값은 승인된 migration(소유자)으로만 바꾼다. 서버는 읽기만.
revoke insert, update, delete, truncate on table public.participation_policy from service_role;
grant select on table public.participation_policy to service_role;

-- ---------------------------------------------------------------------
-- 2. 결과 모양(내부 도움 함수). 성공: ok=true, code=null. 실패: ok=false, code=도메인 오류 코드.
--    order는 회원에게 보여도 되는 열만 담는다(내부 열 inventory_released_at 제외).
-- ---------------------------------------------------------------------
create or replace function public.participation_result(
  p_code text,
  p_message text,
  p_order public.orders default null,
  p_replay boolean default false,
  p_detail jsonb default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', p_code is null,
    'code', p_code,
    'message', p_message,
    'replay', p_replay,
    'detail', p_detail,
    'order', case when (p_order).id is null then null else jsonb_build_object(
      'id', (p_order).id,
      'campaign_id', (p_order).campaign_id,
      'quantity', (p_order).quantity,
      'total_krw', (p_order).total_krw,
      'order_status', (p_order).order_status,
      'payment_status', (p_order).payment_status,
      'expires_at', (p_order).expires_at,
      'version', (p_order).version
    ) end
  );
$$;

-- 같은 멱등키로 다시 온 신청: 입력이 같으면 처음 결과, 다르면 CONFLICT.
create or replace function public.participation_apply_replay(
  p_existing public.orders,
  p_campaign_id uuid,
  p_quantity integer
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when (p_existing).campaign_id = p_campaign_id and (p_existing).quantity = p_quantity
      then public.participation_result(null, '이미 받은 신청입니다.', p_existing, true)
    else public.participation_result('CONFLICT', '같은 요청 번호로 다른 신청을 보낼 수 없습니다.')
  end;
$$;

-- ---------------------------------------------------------------------
-- 3. 신청(참여). 수량 = 신청 수량(재고·1인 상한 검사).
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

-- ---------------------------------------------------------------------
-- 4. 회원 본인 취소. 미입금 = 바로 취소(재고 복원 1회), 입금 확인 요청 이후 = 취소 요청(환불은 F04).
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
-- 5. 예약 만료. 미입금 + expires_at <= now()인 진행 주문만.
--    participation_expire_campaign: 한 캠페인 정리(내부 도움 함수, 부르는 쪽이 캠페인 잠금을 잡고 있어야 함).
--    participation_expire_due: 서버 배치. 캠페인마다 잠금 → 정리.
-- ---------------------------------------------------------------------
create or replace function public.participation_expire_campaign(p_campaign_id uuid)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_n integer;
begin
  with due as (
    update public.orders o
    set order_status = 'expired', inventory_released_at = now()
    where o.campaign_id = p_campaign_id
      and o.order_status = 'active' and o.payment_status = 'unpaid'
      and o.expires_at is not null and o.expires_at <= now()
      and o.inventory_released_at is null
    returning o.id
  )
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id)
  select null, 'system', 'participation.expire', 'order', due.id::text from due;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.participation_expire_due()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  v_total integer := 0;
begin
  for r in
    select distinct o.campaign_id
    from public.orders o
    where o.order_status = 'active' and o.payment_status = 'unpaid'
      and o.expires_at is not null and o.expires_at <= now()
    order by o.campaign_id
  loop
    perform 1 from public.campaigns c where c.id = r.campaign_id for update;
    v_total := v_total + public.participation_expire_campaign(r.campaign_id);
  end loop;
  return jsonb_build_object('ok', true, 'expired', v_total);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. 캠페인 수량 요약(화면용). 목표 진행은 goal_basis가 정해졌을 때만 계산한다.
-- ---------------------------------------------------------------------
create or replace function public.participation_campaign_summary(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns%rowtype;
  v_applied bigint;
  v_verified bigint;
  v_counted bigint;
begin
  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then
    return public.participation_result('NOT_OPEN', '캠페인을 찾을 수 없습니다.');
  end if;
  select coalesce(sum(o.quantity), 0),
         coalesce(sum(o.quantity) filter (where o.payment_status = 'verified'), 0)
    into v_applied, v_verified
  from public.orders o
  where o.campaign_id = p_campaign_id and o.order_status in ('active', 'cancellation_requested', 'completed');

  v_counted := case v_campaign.goal_basis when 'verified' then v_verified when 'applied' then v_applied end;
  return jsonb_build_object(
    'ok', true,
    'applied_qty', v_applied,
    'verified_qty', v_verified,
    'max_qty', v_campaign.max_qty,
    'remaining', case when v_campaign.max_qty is null then null else greatest(0, v_campaign.max_qty - v_applied) end,
    'goal', case when v_campaign.goal_basis is null or v_campaign.min_goal_qty is null then null else jsonb_build_object(
      'basis', v_campaign.goal_basis,
      'counted_qty', v_counted,
      'min_goal_qty', v_campaign.min_goal_qty,
      'remaining_to_goal', greatest(0, v_campaign.min_goal_qty - v_counted),
      'reached', v_counted >= v_campaign.min_goal_qty
    ) end
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 7. 권한
-- ---------------------------------------------------------------------
revoke all on function public.participation_result(text, text, public.orders, boolean, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.participation_apply_replay(public.orders, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.participation_apply(uuid, uuid, integer, text, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_cancel(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_expire_campaign(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_expire_due() from public, anon, authenticated, service_role;
revoke all on function public.participation_campaign_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function public.participation_apply(uuid, uuid, integer, text, text) to service_role;
grant execute on function public.participation_cancel(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_expire_due() to service_role;
grant execute on function public.participation_campaign_summary(uuid) to service_role;

-- 감사 없이 주문을 지워 재고가 되돌아가는 길을 막는다(R2). UPDATE·INSERT·SELECT는 그대로.
revoke delete, truncate on table public.orders from service_role;
