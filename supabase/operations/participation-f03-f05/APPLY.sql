-- F03~F05 참여·입금·환불·알림 대기열 운영 적용 한 묶음. BE-F03-F05 운영 준비물, 2026-12-09 Claude-backend
-- 주인님 운영 DB 적용 승인 뒤에만 실행한다. 순서: PRECHECK.sql(ok_to_apply = true 확인) → 이 파일 → PRECHECK.sql(applied_ok = true 확인).
-- 한 트랜잭션(begin … commit): 어느 한 곳에서 멈추면 아무것도 바뀌지 않는다.
-- 아래 migration 5개를 바이트 그대로 순서대로 붙였다(각 파일 자체 멈춤 조건 그대로). 이 파일은 손으로 고치지 않는다.
-- 실거래 스위치 TRANSACTIONS_ENABLED(앱 코드 상수 false)는 그대로라 적용 뒤에도 앱은 이 함수들을 부르지 않는다.
-- migration 적용 기록 표(supabase_migrations.schema_migrations)는 건드리지 않는다(지금까지처럼 SQL 편집기 직접 적용).
--
-- 포함 파일(sha256)
--   1. 20261209130000_participation_apply_cancel.sql  b26e719bad99d4cbbbded2a12bf3a9523f4d9e3d94fca0d71bfdbaed83a6c63a
--   2. 20261209140000_participation_policy_values.sql  19f11db97e02815d907e222c7cf4aaaec4d51cf64c7ca2b04bf96824246668ba
--   3. 20261209150000_participation_payment_refund.sql  ac055b89b7e024e94be35b46dff588d0b938cc1a7f9ebccf466312f93c1be136
--   4. 20261209155000_participation_policy_guards.sql  5ed241cfa49f7ff6c57a91a01791da78e7a269921d952f710433624f60810257
--   5. 20261209160000_participation_notification_outbox.sql  2ed4c9df744338072cfbb6b2a077af1b4da36043c48b5454b0a5b6aa2b33dfeb

begin;

-- 시작 확인: 새 객체가 하나도 없고 돈 기록이 없어야 한다(PRECHECK ok_to_apply의 핵심만 다시 확인).
do $ops_guard$
declare
  v_new bigint;
  v_money bigint;
begin
  select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relname in ('participation_policy', 'notification_outbox', 'notification_failures',
                                                        'refunds_one_open_per_order'))
       + (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'participation\_%' or p.proname like 'notification\_%'
                 or p.proname in ('campaigns_payment_deadline_follow', 'payment_records_guard', 'refunds_guard',
                                  'orders_notify', 'campaigns_notify')))
       + (select count(*) from pg_constraint co where co.conrelid = 'public.campaigns'::regclass
           and co.conname = 'campaigns_payment_deadline_window')
    into v_new;
  if v_new <> 0 then
    raise exception 'F03-F05 APPLY 멈춤: 이미 있는 새 객체 %개(적용됐거나 일부만 적용됨). PRECHECK 결과를 알리세요.', v_new
      using errcode = 'check_violation';
  end if;
  select (select count(*) from public.orders) + (select count(*) from public.payment_records) + (select count(*) from public.refunds)
    into v_money;
  if v_money <> 0 then
    raise exception 'F03-F05 APPLY 멈춤: 주문·입금·환불 기록 %개가 있습니다. 적용하지 말고 알리세요.', v_money
      using errcode = 'check_violation';
  end if;
end;
$ops_guard$;

-- >>>>> 1/5 20261209130000_participation_apply_cancel.sql 시작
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
-- <<<<< 1/5 20261209130000_participation_apply_cancel.sql 끝

-- >>>>> 2/5 20261209140000_participation_policy_values.sql 시작
-- =====================================================================
-- F03 R3 참여 정책 값 반영 (BE-F03-R3-POLICY-VALUES)
-- 2026-12-09 · Claude-backend · 배정 msg_50e3e1b44741(Claude-master)
-- 근거: handoff/workspace/.ai/decisions/DEC-002-003-PAYMENT-POLICY-20261209.md
--       (주인님 "추천대로", 질문 8개 모두 추천안)
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인.
--
-- 바꾸지 않는 것: 실거래 스위치 TRANSACTIONS_ENABLED(코드 상수 false). 이 파일을 적용해도 앱은 신청 함수를 부르지 않는다.
--
-- 하는 일
--   1. participation_policy 한 줄에 결정 값을 넣는다(정책 버전 'dec002-003-20261209').
--        결정 1 수납: 계좌 입금 뒤 관리자 확인            → payment_method = 'manual_bank_transfer'
--        결정 2 수수료: 10%, 판매자 정산에서 뗌          → fee_rate_bp = 1000, fee_payer = 'seller'(구매자 금액은 책값+배송비 그대로)
--        결정 3 순서: 신청으로 수량을 먼저 잡고 입금      → payment_order = 'apply_then_pay'
--        결정 8 미달: 입금한 분께 전액 환불               → shortfall_action = 'refund_all'
--   2. 캠페인 기본값(관리자가 캠페인을 만들 때 비워 두면 들어가는 값)
--        결정 4 목표 기준: 입금 확인 수량                 → goal_basis default 'verified'
--        결정 5 예약 시간: 72시간                         → reservation_ttl default '72 hours'
--        결정 7 1인 상한: 캠페인마다 관리자가 정함, 기본 5 → per_user_limit default 5
--        결정 6 입금 기한: 모집 마감과 같음               → 트리거 campaigns_payment_deadline_follow
--          · 비워 두면 closes_at으로 채운다.
--          · 마감(closes_at)을 옮길 때 입금 기한이 옛 마감과 같았으면 함께 옮긴다.
--          · 관리자가 일부러 다른 값을 넣은 경우는 덮지 않는다(그 값은 화면·검수에서 결정과 다른지 본다).
--   3. 기존 캠페인 행: 위 네 열이 비어 있는 곳만 같은 값으로 채운다(이미 값이 있는 열은 그대로).
--        운영 적용 전 확인 쿼리(아래 '적용 전 점검')로 몇 행이 바뀌는지 먼저 본다.
--
-- 목표 기준 'applied' 값은 check 제약에서 지우지 않는다(옛 값 호환). 결정과 다른 값은 시험·검수로 막는다.
--
-- 적용 전 점검(운영, 읽기만):
--   select count(*) filter (where goal_basis is null) goal_null, count(*) filter (where per_user_limit is null) limit_null,
--          count(*) filter (where reservation_ttl is null) ttl_null, count(*) filter (where payment_deadline_at is null) deadline_null,
--          count(*) total from public.campaigns;
--   select * from public.participation_policy;   -- 한 줄, 값 전부 null이어야 함(아니면 멈춤)
--
-- 되돌리기: participation_policy 값을 null로, 네 열 default 삭제, 트리거·함수 삭제. 채운 기존 행은 점검 결과로 되돌린다.
-- =====================================================================

-- 1. 정책 한 줄 (값이 비어 있을 때만 채운다. 이미 다른 값이 있으면 멈춘다)
do $$
declare
  v public.participation_policy%rowtype;
begin
  select * into v from public.participation_policy where id;
  if not found then
    raise exception 'participation_policy row missing' using errcode = 'no_data_found';
  end if;
  if v.policy_version is not null or v.payment_method is not null or v.fee_rate_bp is not null or v.fee_payer is not null
     or v.payment_order is not null or v.shortfall_action is not null then
    raise exception 'participation_policy already has values; stop and compare' using errcode = 'check_violation';
  end if;
end;
$$;

update public.participation_policy
set policy_version = 'dec002-003-20261209',
    payment_method = 'manual_bank_transfer',
    fee_rate_bp = 1000,
    fee_payer = 'seller',
    payment_order = 'apply_then_pay',
    shortfall_action = 'refund_all',
    decision_ref = 'DEC-002-003-PAYMENT-POLICY-20261209'
where id;

-- 2. 캠페인 기본값
alter table public.campaigns alter column goal_basis set default 'verified';
alter table public.campaigns alter column reservation_ttl set default interval '72 hours';
alter table public.campaigns alter column per_user_limit set default 5;

create or replace function public.campaigns_payment_deadline_follow()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.payment_deadline_at is null then
    new.payment_deadline_at := new.closes_at;
  elsif tg_op = 'UPDATE'
        and new.closes_at is distinct from old.closes_at
        and old.payment_deadline_at is not distinct from old.closes_at
        and new.payment_deadline_at is not distinct from old.payment_deadline_at then
    -- 입금 기한이 옛 마감과 같았고 이번에 따로 바꾸지 않았다면 새 마감을 따라간다.
    new.payment_deadline_at := new.closes_at;
  end if;
  return new;
end;
$$;
revoke all on function public.campaigns_payment_deadline_follow() from public, anon, authenticated, service_role;

create trigger campaigns_payment_deadline_follow
  before insert or update of closes_at, payment_deadline_at on public.campaigns
  for each row execute function public.campaigns_payment_deadline_follow();

-- 3. 기존 캠페인 행: 비어 있는 열만
update public.campaigns
set goal_basis = coalesce(goal_basis, 'verified'),
    reservation_ttl = coalesce(reservation_ttl, interval '72 hours'),
    per_user_limit = coalesce(per_user_limit, 5),
    payment_deadline_at = coalesce(payment_deadline_at, closes_at)
where goal_basis is null or reservation_ttl is null or per_user_limit is null
   or (payment_deadline_at is null and closes_at is not null);
-- <<<<< 2/5 20261209140000_participation_policy_values.sql 끝

-- >>>>> 3/5 20261209150000_participation_payment_refund.sql 시작
-- =====================================================================
-- F04 수동 입금 확인 · 관리자 입금 처리 · 환불 · 목표 미달 전액 환불 (BE-F04-PAYMENT-REFUND)
-- 2026-12-09 · Claude-backend · 배정 msg_50e3e1b44741 2번(Claude-master)
-- 근거: DEC-002·003(계좌 입금 뒤 관리자 확인, 미달 시 전액 환불), src/lib/domain/order-states.ts·money.ts,
--       F03 함수(20261209130000), R3 정책 값(20261209140000), Claude-test 검수 F03·R2 넘길 점.
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인. 실거래 스위치 TRANSACTIONS_ENABLED(코드 상수 false) 그대로.
--
-- 함수(모두 service_role 전용 SECURITY DEFINER, 빈 search_path, 결과는 F03과 같은 jsonb 모양)
--   회원  participation_report_payment(p_user_id, p_order_id, p_expected_version, p_member_note)   "입금했어요"
--   관리자 participation_admin_verify_payment(p_actor_id, p_order_id, p_expected_version, p_received_krw, p_reconciliation_ref)
--   관리자 participation_admin_reject_report(p_actor_id, p_order_id, p_expected_version, p_reason)  "입금 내역 없음"
--   관리자 participation_admin_cancel_order(p_actor_id, p_order_id, p_expected_version, p_reason)   취소(+환불 접수)
--   관리자 participation_admin_refund_step(p_actor_id, p_order_id, p_expected_version, p_step, p_payout_ref, p_note)
--   관리자 participation_admin_close_shortfall(p_actor_id, p_campaign_id, p_reason)                 미달 전액 환불
--   관리자 participation_admin_list_orders(p_actor_id, p_campaign_id)                               입금·환불 화면 목록
--
-- 넘길 점 반영
--   1. 입금 확인 요청 때 expires_at 지난 주문 거르기: 캠페인 잠금 뒤 그 캠페인 만료분을 먼저 정리하고(F03 도움 함수),
--      그 주문이 만료됐으면 INVALID_TRANSITION. 만료 시각 경계는 F03과 같다(expires_at <= now()이면 만료).
--   2. 주문 쓰기는 함수만: orders·payment_records·refunds의 service_role INSERT/UPDATE/DELETE/TRUNCATE를 회수한다
--      (SELECT는 유지). 종료 상태 보호 트리거 시험(grants-invariants)은 소유자 권한으로 같은 트리거를 확인하도록 바꿨다.
--   3. 관리자 reported → unpaid 되돌리기 규칙: 진행 중(active) 주문만 unpaid로 되돌린다. 취소 요청(cancellation_requested)
--      주문에서 입금 내역이 없으면 되돌리지 않고 바로 취소(재고 복원 1회)한다. 그래서 "취소 요청 + 미입금"으로
--      멈춰 재고를 계속 잡는 상태가 생기지 않는다.
--   4. 미달 시 전액 환불(결정 8): 모집이 끝났고(마감 지남 또는 모집 마감·취소) 입금 확인 수량이 목표보다 적으면
--      캠페인을 모집 취소로 바꾸고, 미입금 주문은 취소, 입금 확인·대사 중 주문은 취소+전액 환불 접수. 다시 불러도 새로 바뀌는 것 없음.
--      입금 확인 요청(reported) 주문이 하나라도 남아 있으면 아무것도 바꾸지 않고 CONFLICT(남은 건수)로 멈춘다(R2 다).
--
-- F04 R2 (검수 TEST-BE-F04-PAYMENT-REFUND-QA, 배정 msg_190201fe4822)
--   가. 받은 돈 = 입금 기록 합계(나눠 들어온 돈 모두). 환불 금액·누계 한도도 합계 기준.
--   나. 관리자 입금 확인도 캠페인 잠금 뒤 만료분을 먼저 정리(만료 시각 지난 주문의 돈은 늦은 돈 mismatch). version은 정리 전에 대조.
--   다. 확인 요청이 남은 캠페인은 미달 처리를 멈춤.
--   라. 입금·환불 기록 보호 트리거: 지우기 금지, 주문·금액 바꾸기 금지, 끝난 기록(입금 verified·mismatch·rejected,
--       환불 completed·rejected) 바꾸기 금지, 환불 상태는 requested → processing → completed 또는 requested·processing → rejected만.
--   사. 입금 확인 때 회원 확인 요청 기록(reported)을 그 입금 기록으로 닫는다(reported가 남지 않음).
--   마·바(반려 환불 다시 접수, 환불 완료 뒤 온 돈 기록)는 넣지 않음: 운영에 있는 orders_guard가 환불 completed·rejected와
--       입금 verified를 끝 상태로 막는다. 길을 열려면 그 보호 규칙을 바꿔야 해서 주인님 결정 뒤 따로 한다.
--
-- 돈 규칙
--   * 관리자 입금 확인 한 번 = 입금 한 건 기록. 받은 돈 = 기록한 입금 합계(R2). 합계가 주문 금액과 정확히 같을 때만
--     verified, 다르면 mismatch(모자란 돈이 더 들어와 합계가 맞으면 verified).
--   * 취소·만료된 주문에 늦게 온 돈은 mismatch로만 기록(자동 verified 금지, M05). 환불은 관리자 취소 함수로 접수.
--   * 환불 금액 = 받은 돈 전부(기록한 입금 합계). 주문당 진행 중·완료 환불은 하나.
--   * 환불 완료는 지급 참조(payout_ref) 필수, 누적 완료 환불은 받은 돈 합계를 넘지 못한다.
--   * 환불을 시작한 뒤에는 입금을 더 기록하지 않는다(환불 금액이 어긋나지 않게). 입금은 환불 전에 모두 기록.
--   * 수수료(10%, 판매자 정산)는 정산 단계 일이라 여기서 계산하지 않는다. 회원 환불은 받은 돈 전액.
--   * 계좌번호 같은 금융 원문은 저장하지 않는다(대사 참조·지급 참조는 내부 메모 번호, 100자 이하).
--
-- 목표 달성: 입금 확인 때 goal_basis = verified 기준으로 처음 목표에 닿으면 campaigns.goal_first_reached_at을 한 번 채운다(F05 알림용).
-- 잠금 순서: 캠페인 → 주문 → 입금·환불 기록(F03과 같음).
--
-- 되돌리기: 아래 함수, 입금·환불 보호 트리거 2개, refunds 부분 유일 색인을 지우고, 세 표에 service_role 쓰기 권한을 다시 준다.
-- =====================================================================

-- 주문당 진행 중·완료 환불은 하나
create unique index refunds_one_open_per_order on public.refunds (order_id)
  where status in ('requested', 'processing', 'completed');

-- ---------------------------------------------------------------------
-- R2 라: 입금·환불 기록 보호(소유자 권한 SQL 실수까지 막음. service_role 쓰기는 아래에서 회수)
-- ---------------------------------------------------------------------
create or replace function public.payment_records_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment_records rows cannot be deleted' using errcode = 'check_violation';
  end if;
  if new.order_id is distinct from old.order_id or new.expected_krw is distinct from old.expected_krw
     or new.created_at is distinct from old.created_at or new.member_note is distinct from old.member_note then
    raise exception 'payment_records order·expected·note are immutable' using errcode = 'check_violation';
  end if;
  if old.status <> 'reported' and row(new.*) is distinct from row(old.*) then
    raise exception 'payment_records % is terminal', old.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger payment_records_guard before update or delete on public.payment_records
  for each row execute function public.payment_records_guard();

create or replace function public.refunds_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'refunds rows cannot be deleted' using errcode = 'check_violation';
  end if;
  if new.order_id is distinct from old.order_id or new.amount_krw is distinct from old.amount_krw
     or new.created_at is distinct from old.created_at then
    raise exception 'refunds order·amount are immutable' using errcode = 'check_violation';
  end if;
  if old.status in ('completed', 'rejected') and row(new.*) is distinct from row(old.*) then
    raise exception 'refunds % is terminal', old.status using errcode = 'check_violation';
  end if;
  if new.status <> old.status and not (
       (old.status = 'requested' and new.status in ('processing', 'rejected'))
       or (old.status = 'processing' and new.status in ('completed', 'rejected'))) then
    raise exception 'refunds status % -> % not allowed', old.status, new.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger refunds_guard before update or delete on public.refunds
  for each row execute function public.refunds_guard();

-- ---------------------------------------------------------------------
-- 내부 도움 함수
-- ---------------------------------------------------------------------
-- 승인된 관리자(admin 역할 + approved)인가. 결과 모양을 지키려고 예외 대신 불리언.
create or replace function public.participation_actor_is_admin(p_actor_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_actor_id is not null and exists (
    select 1 from public.role_assignments ra
    join public.profiles p on p.id = ra.user_id
    where ra.user_id = p_actor_id and ra.role = 'admin' and p.approval_status = 'approved'
  );
$$;

-- 받은 돈 = 기록한 입금(verified·mismatch) 합계. 없으면 0. (R2 가: 나눠 들어온 돈을 모두 센다)
create or replace function public.participation_received_krw(p_order_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(pr.received_krw), 0)::bigint from public.payment_records pr
  where pr.order_id = p_order_id and pr.status in ('verified', 'mismatch') and pr.received_krw is not null;
$$;

-- 관리자 취소의 공통 부분(부르는 쪽이 캠페인·주문 잠금을 잡고 있어야 함). 결과 jsonb.
--   미입금: cancelled + 재고 복원. 입금 확인·대사 중: cancelled + 재고 복원 + 전액 환불 접수.
--   입금 확인 요청(reported): 확인 전이라 취소하지 않고 CONFLICT(먼저 입금 확인 또는 내역 없음 처리).
--   이미 취소·만료 + 대사 중(늦은 입금) + 환불 없음: 전액 환불만 접수.
create or replace function public.participation_admin_cancel_core(
  p_actor_id uuid,
  p_order public.orders,
  p_reason text,
  p_action text
)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_order public.orders%rowtype := p_order;
  v_received bigint;
begin
  if v_order.fulfillment_status in ('shipped', 'delivered', 'released') or v_order.order_status = 'completed' then
    return public.participation_result('CONFLICT', '이미 보냈거나 전달한 주문은 취소할 수 없습니다.', v_order);
  end if;
  if v_order.payment_status = 'reported' then
    return public.participation_result('CONFLICT', '입금 확인 요청이 있습니다. 먼저 입금을 확인하거나 내역 없음으로 처리해 주세요.', v_order);
  end if;

  if v_order.order_status in ('cancelled', 'expired') then
    if v_order.payment_status = 'mismatch' and v_order.refund_status = 'none' then
      v_received := public.participation_received_krw(v_order.id);
      if v_received <= 0 then
        return public.participation_result('CONFLICT', '환불할 받은 돈 기록이 없습니다.', v_order);
      end if;
      insert into public.refunds (order_id, amount_krw, status, internal_note) values (v_order.id, v_received, 'requested', p_reason);
      update public.orders o set refund_status = 'requested' where o.id = v_order.id returning * into v_order;
      insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
      values (p_actor_id, case when p_actor_id is null then 'system' else 'admin' end, p_action || '.refund_late', 'order',
              v_order.id::text, p_reason, jsonb_build_object('amount_krw', v_received));
      return public.participation_result(null, '늦게 온 입금의 환불을 접수했습니다.', v_order);
    end if;
    return public.participation_result(null, '이미 닫힌 주문입니다.', v_order, true);
  end if;

  if v_order.payment_status = 'unpaid' then
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now()
    where o.id = v_order.id
    returning * into v_order;
    v_received := 0;
  else
    -- verified 또는 mismatch: 받은 돈 전액 환불 접수
    v_received := public.participation_received_krw(v_order.id);
    if v_received <= 0 then
      return public.participation_result('CONFLICT', '환불할 받은 돈 기록이 없습니다.', v_order);
    end if;
    if v_order.refund_status = 'none' then
      insert into public.refunds (order_id, amount_krw, status, internal_note) values (v_order.id, v_received, 'requested', p_reason);
    end if;
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now(),
        refund_status = case when o.refund_status = 'none' then 'requested' else o.refund_status end
    where o.id = v_order.id
    returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, case when p_actor_id is null then 'system' else 'admin' end, p_action, 'order', v_order.id::text, p_reason,
          jsonb_build_object('payment_status', v_order.payment_status, 'refund_krw', v_received));
  return public.participation_result(null,
    case when v_received > 0 then '취소하고 전액 환불을 접수했습니다.' else '취소했습니다.' end, v_order);
end;
$$;

-- 주문 잠금 공통: 캠페인 → 주문. 없으면 null.
create or replace function public.participation_lock_order(p_order_id uuid)
returns public.orders
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_campaign_id uuid;
  v_order public.orders%rowtype;
begin
  select o.campaign_id into v_campaign_id from public.orders o where o.id = p_order_id;
  if not found then
    return null;
  end if;
  perform 1 from public.campaigns c where c.id = v_campaign_id for update;
  select * into v_order from public.orders o where o.id = p_order_id for update;
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. 회원 "입금했어요"(확인 요청). 입금 완료가 아니라 관리자 확인 요청일 뿐이다.
-- ---------------------------------------------------------------------
create or replace function public.participation_report_payment(
  p_user_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_member_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_note text := nullif(btrim(p_member_note), '');
begin
  if p_user_id is null or p_order_id is null or p_expected_version is null then
    return public.participation_result('INVALID_INPUT', '입금 확인 요청 정보가 비어 있습니다.');
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    return public.participation_result('INVALID_INPUT', '메모는 200자까지 쓸 수 있습니다.');
  end if;
  if not exists (select 1 from public.orders o where o.id = p_order_id and o.user_id = p_user_id) then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  -- 넘길 점 1: 만료 시각이 지났으면 먼저 정리(캠페인 잠금 아래).
  perform public.participation_expire_campaign(v_order.campaign_id);
  select * into v_order from public.orders o where o.id = p_order_id;

  if v_order.payment_status = 'reported' and v_order.order_status = 'active' then
    return public.participation_result(null, '이미 입금 확인을 요청했습니다.', v_order, true);
  end if;
  if v_order.order_status = 'expired' then
    return public.participation_result('INVALID_TRANSITION', '입금 기다리는 시간이 지나 신청이 풀렸습니다. 다시 신청해 주세요.', v_order);
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  if v_order.order_status <> 'active' or v_order.payment_status <> 'unpaid' then
    return public.participation_result('INVALID_TRANSITION', '입금 확인을 요청할 수 있는 주문이 아닙니다.', v_order);
  end if;

  update public.orders o set payment_status = 'reported' where o.id = p_order_id returning * into v_order;
  insert into public.payment_records (order_id, expected_krw, status, member_note)
  values (p_order_id, v_order.total_krw, 'reported', v_note);
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_user_id, 'member', 'payment.report', 'order', p_order_id::text, jsonb_build_object('expected_krw', v_order.total_krw));
  return public.participation_result(null, '입금 확인을 요청했습니다. 관리자가 확인하면 알려 드립니다.', v_order);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. 관리자 입금 확인. 금액이 같으면 verified, 다르면 mismatch. 닫힌 주문의 늦은 돈은 mismatch만.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_verify_payment(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_received_krw bigint,
  p_reconciliation_ref text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_ref text := nullif(btrim(p_reconciliation_ref), '');
  v_status text;
  v_total_received bigint;
  v_campaign public.campaigns%rowtype;
  v_verified_qty bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or p_received_krw is null or p_received_krw < 0
     or p_received_krw > 100000000 then
    return public.participation_result('INVALID_AMOUNT', '받은 금액은 0원 이상 1억 원 이하의 정수여야 합니다.');
  end if;
  if v_ref is not null and char_length(v_ref) > 100 then
    return public.participation_result('INVALID_INPUT', '대사 참조는 100자까지 쓸 수 있습니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  -- version은 정리 전에 대조한다(관리자가 본 화면 기준). 정리 때문에 version이 올라도 결과가 갈리지 않게.
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  -- R2 나: 신청·확인 요청과 같이 캠페인 잠금 아래 만료분을 먼저 정리한다. 만료 시각이 지난 주문의 돈은 늦은 돈(mismatch).
  perform public.participation_expire_campaign(v_order.campaign_id);
  select * into v_order from public.orders o where o.id = p_order_id;
  if v_order.payment_status = 'verified' then
    return public.participation_result('INVALID_TRANSITION', '이미 입금 확인된 주문입니다.', v_order);
  end if;
  if v_order.refund_status <> 'none' then
    return public.participation_result('INVALID_TRANSITION', '환불 절차가 시작된 주문입니다. 입금은 환불을 시작하기 전에 모두 기록해 주세요.', v_order);
  end if;

  -- R2 가: 이번 입금 한 건을 기록하고, 받은 돈 = 지금까지 기록한 입금 합계.
  v_total_received := public.participation_received_krw(p_order_id) + p_received_krw;
  if v_order.order_status in ('active', 'cancellation_requested') and v_total_received = v_order.total_krw then
    v_status := 'verified';
  else
    -- 합계가 주문 금액과 다르거나, 닫힌 주문(취소·만료)에 늦게 온 돈(M05)
    v_status := 'mismatch';
  end if;

  -- R2 사: 회원 확인 요청 때 만든 기록이 열려 있으면 그 기록을 이번 입금 기록으로 닫는다(reported가 남지 않게).
  update public.payment_records pr
  set received_krw = p_received_krw, status = v_status, reconciliation_ref = v_ref, verified_by = p_actor_id, verified_at = now()
  where pr.id = (select x.id from public.payment_records x where x.order_id = p_order_id and x.status = 'reported'
                 order by x.created_at desc, x.id desc limit 1);
  if not found then
    insert into public.payment_records (order_id, expected_krw, received_krw, status, reconciliation_ref, verified_by, verified_at)
    values (p_order_id, v_order.total_krw, p_received_krw, v_status, v_ref, p_actor_id, now());
  end if;
  update public.orders o set payment_status = v_status where o.id = p_order_id returning * into v_order;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'payment.' || v_status, 'order', p_order_id::text,
          jsonb_build_object('expected_krw', v_order.total_krw, 'received_krw', p_received_krw,
                             'received_total_krw', v_total_received, 'order_status', v_order.order_status));

  -- 목표 첫 달성(입금 확인 수량 기준) 한 번 기록
  if v_status = 'verified' then
    select * into v_campaign from public.campaigns c where c.id = v_order.campaign_id;
    if v_campaign.goal_first_reached_at is null and v_campaign.goal_basis = 'verified' and v_campaign.min_goal_qty is not null then
      select coalesce(sum(o.quantity), 0) into v_verified_qty from public.orders o
      where o.campaign_id = v_order.campaign_id and o.payment_status = 'verified'
        and o.order_status in ('active', 'cancellation_requested', 'completed');
      if v_verified_qty >= v_campaign.min_goal_qty then
        update public.campaigns c set goal_first_reached_at = now() where c.id = v_order.campaign_id;
        insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
        values (p_actor_id, 'admin', 'campaign.goal_reached', 'campaign', v_order.campaign_id::text,
                jsonb_build_object('verified_qty', v_verified_qty, 'min_goal_qty', v_campaign.min_goal_qty));
      end if;
    end if;
  end if;

  return public.participation_result(null,
    case when v_status = 'verified' then '입금을 확인했습니다.' else '금액이 달라 대사가 필요한 입금으로 기록했습니다.' end,
    v_order, false, jsonb_build_object('payment_record_status', v_status, 'received_total_krw', v_total_received));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 관리자 "입금 내역 없음"(확인 요청 반려). 넘길 점 3의 되돌리기 규칙.
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 4. 관리자 취소(취소 요청 승인 포함). 받은 돈이 있으면 전액 환불 접수.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_cancel_order(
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
  if p_order_id is null or p_expected_version is null or v_reason is null or char_length(v_reason) > 1000 then
    return public.participation_result('INVALID_INPUT', '취소 사유(1~1000자)가 필요합니다.');
  end if;
  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  return public.participation_admin_cancel_core(p_actor_id, v_order, v_reason, 'order.admin_cancel');
end;
$$;

-- ---------------------------------------------------------------------
-- 5. 환불 단계: start(requested → processing) / complete(processing → completed, 지급 참조 필수) / reject.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_refund_step(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_step text,
  p_payout_ref text default null,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_refund public.refunds%rowtype;
  v_payout text := nullif(btrim(p_payout_ref), '');
  v_note text := nullif(btrim(p_note), '');
  v_received bigint;
  v_done bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or p_step is null or p_step not in ('start', 'complete', 'reject') then
    return public.participation_result('INVALID_INPUT', '환불 단계가 올바르지 않습니다.');
  end if;
  if (v_payout is not null and char_length(v_payout) > 100) or (v_note is not null and char_length(v_note) > 1000) then
    return public.participation_result('INVALID_INPUT', '지급 참조는 100자, 메모는 1000자까지 쓸 수 있습니다.');
  end if;
  if p_step = 'complete' and v_payout is null then
    return public.participation_result('INVALID_INPUT', '환불 완료에는 지급 참조가 필요합니다.');
  end if;
  if p_step = 'reject' and v_note is null then
    return public.participation_result('INVALID_INPUT', '환불 반려에는 사유가 필요합니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  select * into v_refund from public.refunds r
  where r.order_id = p_order_id and r.status in ('requested', 'processing')
  for update;
  if not found then
    return public.participation_result('INVALID_TRANSITION', '진행 중인 환불이 없습니다.', v_order);
  end if;

  if p_step = 'start' then
    if v_refund.status <> 'requested' then
      return public.participation_result('INVALID_TRANSITION', '접수된 환불만 처리를 시작할 수 있습니다.', v_order);
    end if;
    update public.refunds r set status = 'processing' where r.id = v_refund.id;
    update public.orders o set refund_status = 'processing' where o.id = p_order_id returning * into v_order;
  elsif p_step = 'complete' then
    if v_refund.status <> 'processing' then
      return public.participation_result('INVALID_TRANSITION', '처리 중인 환불만 완료할 수 있습니다.', v_order);
    end if;
    v_received := public.participation_received_krw(p_order_id);
    select coalesce(sum(r.amount_krw), 0) into v_done from public.refunds r where r.order_id = p_order_id and r.status = 'completed';
    if v_done + v_refund.amount_krw > v_received then
      return public.participation_result('INVALID_AMOUNT', '누적 환불액이 받은 돈을 넘습니다.', v_order);
    end if;
    update public.refunds r
    set status = 'completed', payout_ref = v_payout, processed_by = p_actor_id, processed_at = now(),
        internal_note = coalesce(v_note, r.internal_note)
    where r.id = v_refund.id;
    update public.orders o set refund_status = 'completed' where o.id = p_order_id returning * into v_order;
  else
    update public.refunds r
    set status = 'rejected', processed_by = p_actor_id, processed_at = now(), internal_note = v_note
    where r.id = v_refund.id;
    update public.orders o set refund_status = 'rejected' where o.id = p_order_id returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'refund.' || p_step, 'order', p_order_id::text, v_note,
          jsonb_build_object('refund_id', v_refund.id, 'amount_krw', v_refund.amount_krw));
  return public.participation_result(null,
    case p_step when 'start' then '환불 처리를 시작했습니다.' when 'complete' then '환불을 완료했습니다.' else '환불을 반려했습니다.' end,
    v_order, false, jsonb_build_object('refund_id', v_refund.id, 'amount_krw', v_refund.amount_krw));
end;
$$;

-- ---------------------------------------------------------------------
-- 6. 목표 미달 전액 환불(결정 8). 모집이 끝났고 입금 확인 수량 < 목표일 때만.
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_close_shortfall(
  p_actor_id uuid,
  p_campaign_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns%rowtype;
  v_policy public.participation_policy%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
  v_verified bigint;
  r public.orders%rowtype;
  v_res jsonb;
  v_cancelled integer := 0;
  v_refunds integer := 0;
  v_requested integer := 0;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_campaign_id is null or v_reason is null or char_length(v_reason) > 1000 then
    return public.participation_result('INVALID_INPUT', '사유(1~1000자)가 필요합니다.');
  end if;
  select * into v_policy from public.participation_policy pp where pp.id;
  if v_policy.shortfall_action is distinct from 'refund_all' then
    return public.participation_result('POLICY_PENDING', '목표 미달 처리 정책이 전액 환불로 정해져 있지 않습니다.');
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    return public.participation_result('NOT_OPEN', '캠페인을 찾을 수 없습니다.');
  end if;
  if v_campaign.min_goal_qty is null or v_campaign.goal_basis is distinct from 'verified' then
    return public.participation_result('POLICY_PENDING', '목표 수량이나 목표 기준(입금 확인)이 정해지지 않았습니다.');
  end if;
  if v_campaign.recruitment_status not in ('closed', 'cancelled')
     and (v_campaign.closes_at is null or now() < v_campaign.closes_at) then
    return public.participation_result('CONFLICT', '모집이 아직 끝나지 않았습니다.');
  end if;

  select coalesce(sum(o.quantity), 0) into v_verified from public.orders o
  where o.campaign_id = p_campaign_id and o.payment_status = 'verified'
    and o.order_status in ('active', 'cancellation_requested', 'completed');
  if v_verified >= v_campaign.min_goal_qty and v_campaign.recruitment_status <> 'cancelled' then
    return public.participation_result('CONFLICT', '목표를 달성한 캠페인입니다.', null, false,
      jsonb_build_object('verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  -- R2 다: 확인 요청(reported)이 남아 있으면 멈춘다. 그 돈이 확인되면 목표를 채울 수도 있어서다.
  select count(*) into v_requested from public.orders o
  where o.campaign_id = p_campaign_id and o.payment_status = 'reported' and o.order_status in ('active', 'cancellation_requested');
  if v_requested > 0 then
    return public.participation_result('CONFLICT',
      '입금 확인 요청이 남아 있습니다. 먼저 입금을 확인하거나 내역 없음으로 처리한 뒤 다시 실행해 주세요.', null, false,
      jsonb_build_object('awaiting_payment_check', v_requested, 'verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  if v_campaign.recruitment_status <> 'cancelled' then
    update public.campaigns c set recruitment_status = 'cancelled' where c.id = p_campaign_id;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
    values (p_actor_id, 'admin', 'campaign.shortfall_cancel', 'campaign', p_campaign_id::text, v_reason,
            jsonb_build_object('verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  -- 주문 잠금(캠페인 다음), id 순서
  for r in
    select * from public.orders o
    where o.campaign_id = p_campaign_id and o.order_status in ('active', 'cancellation_requested')
    order by o.id
    for update
  loop
    -- 위에서 확인 요청이 없음을 확인했으므로 미입금·입금 확인·대사 중 주문만 남는다.
    v_res := public.participation_admin_cancel_core(p_actor_id, r, v_reason, 'order.shortfall_cancel');
    if (v_res ->> 'ok')::boolean then
      v_cancelled := v_cancelled + 1;
      if r.payment_status in ('verified', 'mismatch') then
        v_refunds := v_refunds + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'code', null, 'message', '목표 미달로 모집을 취소하고 환불을 접수했습니다.',
    'replay', false, 'order', null,
    'detail', jsonb_build_object('cancelled', v_cancelled, 'refunds_requested', v_refunds,
                                 'verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. 관리자 입금·환불 화면 목록. 회원 메일·연락처는 담지 않는다(표시 이름만).
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_list_orders(p_actor_id uuid, p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object('orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'user_id', o.user_id, 'display_name', p.display_name,
        'quantity', o.quantity, 'total_krw', o.total_krw,
        'order_status', o.order_status, 'payment_status', o.payment_status,
        'fulfillment_status', o.fulfillment_status, 'refund_status', o.refund_status,
        'expires_at', o.expires_at, 'version', o.version, 'created_at', o.created_at,
        'received_krw', public.participation_received_krw(o.id),
        'member_note', (select pr.member_note from public.payment_records pr
                         where pr.order_id = o.id and pr.member_note is not null order by pr.created_at desc, pr.id desc limit 1),
        'refund', (select jsonb_build_object('id', rf.id, 'amount_krw', rf.amount_krw, 'status', rf.status)
                   from public.refunds rf where rf.order_id = o.id order by rf.created_at desc, rf.id desc limit 1)
      ) order by o.created_at, o.id)
      from public.orders o
      left join public.profiles p on p.id = o.user_id
      where o.campaign_id = p_campaign_id
    ), '[]'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------------
-- 8. 권한
-- ---------------------------------------------------------------------
revoke all on function public.payment_records_guard() from public, anon, authenticated, service_role;
revoke all on function public.refunds_guard() from public, anon, authenticated, service_role;
revoke all on function public.participation_actor_is_admin(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_received_krw(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_cancel_core(uuid, public.orders, text, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_lock_order(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_report_payment(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_verify_payment(uuid, uuid, integer, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_reject_report(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_cancel_order(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_refund_step(uuid, uuid, integer, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_close_shortfall(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_list_orders(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.participation_report_payment(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_verify_payment(uuid, uuid, integer, bigint, text) to service_role;
grant execute on function public.participation_admin_reject_report(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_cancel_order(uuid, uuid, integer, text) to service_role;
grant execute on function public.participation_admin_refund_step(uuid, uuid, integer, text, text, text) to service_role;
grant execute on function public.participation_admin_close_shortfall(uuid, uuid, text) to service_role;
grant execute on function public.participation_admin_list_orders(uuid, uuid) to service_role;

-- 넘길 점 2: 주문·입금·환불 쓰기는 함수만(잠금·멱등·재고·금액 규칙 우회 금지). 읽기는 유지.
revoke insert, update, delete, truncate on table public.orders, public.payment_records, public.refunds from service_role;
-- <<<<< 3/5 20261209150000_participation_payment_refund.sql 끝

-- >>>>> 4/5 20261209155000_participation_policy_guards.sql 시작
-- =====================================================================
-- F03 R4 실거래 켜기 전 고칠 점 2 (BE-F03-R4-POLICY-GUARDS)
-- 2026-12-09 · Claude-backend · 배정 msg_aff2721522c7(Claude-master), 근거 TEST-BE-F03-R3-POLICY-QA-20261209-CC-TEST-01.md
-- 결정: DEC-002-003-PAYMENT-POLICY-20261209 (4 목표 = 입금 확인 수량, 6 입금 기한 = 모집 마감)
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인. 실거래 스위치(TRANSACTIONS_ENABLED 상수 false) 그대로.
--
-- 가. 입금 기한이 모집 마감보다 늦을 수 없다(마감과 같거나 이르게). 모집 시작보다 늦어야 한다.
--     새 check 제약 campaigns_payment_deadline_window. 신청의 예약 만료 = least(지금 + 72시간, 입금 기한)이라
--     이제 예약이 모집 마감을 넘지 않는다. 마감을 앞당겨 따로 둔 기한이 마감보다 늦어지면 저장이 막힌다(관리자가 기한도 고쳐야 함).
-- 나. 목표 기준은 'verified'(입금 확인 수량)만. 기존 제약 campaigns_goal_basis_check에서 'applied'를 뺀다(좁히기).
--     goal_basis 열과 옛 제약은 운영 DB에 이미 있다(20261116000000_initial_foundation, 운영 적용됨).
--
-- 운영 적용 전 확인(아래 DO 블록이 같은 것을 확인하고, 하나라도 다르면 아무것도 바꾸지 않고 멈춘다)
--   1. 옛 제약 정의가 정확히 (goal_basis IS NULL) OR goal_basis = ANY(ARRAY['verified','applied']) 이고 값 목록 전체가 {applied, verified}
--   2. goal_basis = 'applied' 행 0개
--   3. 입금 기한이 마감보다 늦거나 시작보다 이른 행 0개
--   점검 쿼리:
--     select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.campaigns'::regclass and conname = 'campaigns_goal_basis_check';
--     select count(*) from public.campaigns where goal_basis = 'applied';
--     select id, opens_at, closes_at, payment_deadline_at from public.campaigns
--       where payment_deadline_at > closes_at or payment_deadline_at <= opens_at;
--
-- 되돌리기: campaigns_payment_deadline_window 제약을 지우고, campaigns_goal_basis_check를 옛 정의(verified, applied)로 다시 만든다.
-- =====================================================================

do $$
declare
  v_def text;
  v_values text[];
  v_applied bigint;
  v_bad_deadline bigint;
  v_basis_checks integer;
begin
  select pg_get_constraintdef(c.oid) into v_def
  from pg_constraint c
  where c.conrelid = 'public.campaigns'::regclass and c.conname = 'campaigns_goal_basis_check' and c.contype = 'c';
  if v_def is null then
    raise exception 'R4 멈춤: campaigns_goal_basis_check 제약이 없습니다.' using errcode = 'no_data_found';
  end if;
  -- 옛 값 목록 전체 대조(따옴표 안 전체를 뽑아 정렬 비교)
  select array_agg(m[1] order by m[1]) into v_values from regexp_matches(v_def, '''([^'']+)''', 'g') as m;
  if v_values is distinct from array['applied', 'verified']
     or v_def <> 'CHECK (((goal_basis IS NULL) OR (goal_basis = ANY (ARRAY[''verified''::text, ''applied''::text]))))' then
    raise exception 'R4 멈춤: campaigns_goal_basis_check 정의가 예상과 다릅니다: %', v_def using errcode = 'check_violation';
  end if;
  -- goal_basis를 다루는 다른 check 제약이 없어야 한다
  select count(*) into v_basis_checks from pg_constraint c
  where c.conrelid = 'public.campaigns'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%goal_basis%';
  if v_basis_checks <> 1 then
    raise exception 'R4 멈춤: goal_basis check 제약이 %개입니다(1개여야 함).', v_basis_checks using errcode = 'check_violation';
  end if;

  select count(*) into v_applied from public.campaigns where goal_basis = 'applied';
  if v_applied > 0 then
    raise exception 'R4 멈춤: 목표 기준 applied 캠페인이 %개 있습니다. 먼저 정리해야 합니다.', v_applied using errcode = 'check_violation';
  end if;

  select count(*) into v_bad_deadline from public.campaigns
  where payment_deadline_at > closes_at or payment_deadline_at <= opens_at;
  if v_bad_deadline > 0 then
    raise exception 'R4 멈춤: 입금 기한이 모집 기간 밖인 캠페인이 %개 있습니다. 먼저 정리해야 합니다.', v_bad_deadline
      using errcode = 'check_violation';
  end if;
end;
$$;

-- 나. 목표 기준 좁히기
alter table public.campaigns drop constraint campaigns_goal_basis_check;
alter table public.campaigns add constraint campaigns_goal_basis_check
  check (goal_basis is null or goal_basis = 'verified');

-- 가. 입금 기한은 모집 기간 안(시작 < 기한 <= 마감)
alter table public.campaigns add constraint campaigns_payment_deadline_window check (
  payment_deadline_at is null
  or ((closes_at is null or payment_deadline_at <= closes_at) and (opens_at is null or payment_deadline_at > opens_at))
);
-- <<<<< 4/5 20261209155000_participation_policy_guards.sql 끝

-- >>>>> 5/5 20261209160000_participation_notification_outbox.sql 시작
-- =====================================================================
-- F05 운영 알림 대기열(outbox) (BE-F05-NOTIFICATION-OUTBOX)
-- 2026-12-09 · Claude-backend · 배정 msg_50e3e1b44741 3번(Claude-master)
-- 원칙: 실제 메일 발송은 SMTP 키·발송 도메인 전이라 하지 않는다. 보낼 알림을 쌓아 두는 대기열까지만.
--       발송기(대기열을 읽어 보내는 일)는 만들지 않는다. 운영 적용은 별도 승인. 실거래 스위치 꺼짐 그대로.
--
-- 무엇을 쌓나(주문·캠페인 상태가 바뀔 때 DB 트리거가 한 줄씩)
--   회원에게: 신청 접수(입금 안내), 입금 확인, 금액 대조 필요, 입금 내역 없음, 취소됨, 기한 지나 풀림,
--             환불 접수·완료·반려, 목표 달성
--   관리자에게: 입금 확인 요청 들어옴, 취소 요청 들어옴, 금액 대조 필요, 목표 달성, 모집 취소
-- 원칙
--   * 같은 사건은 한 번만: event_key 고유(주문 사건은 종류 + 주문 + 바뀐 뒤 version, 캠페인 사건은 종류 + 캠페인 [+ 회원]).
--   * 연락처(메일·전화) 원문을 담지 않는다. 받는 사람은 회원 번호(recipient_user_id) 또는 관리자 전체(admins).
--     발송기가 보낼 때 그때의 주소를 찾는다(주소가 바뀌어도 옛 주소로 보내지 않음, 탈퇴 회원 주소를 대기열에 남기지 않음).
--   * payload에는 번호·수량·금액·상태만. 계좌번호 같은 금융 원문 없음.
--   * 쓰기는 트리거와 관리자 함수만. service_role은 읽기만, 클라이언트 역할은 아무 권한 없음.
--   * 보호 트리거: 지우기 금지, 내용 바꾸기 금지, 끝난 알림(sent·cancelled) 바꾸기 금지.
--   * 상태: pending(보낼 차례) → sent(보냄) / failed(실패, 다시 pending 가능) / cancelled(관리자가 취소).
--     이번에는 sent로 바꾸는 함수가 없다(발송기 없음).
--
-- 관리자 함수(service_role 전용 SECURITY DEFINER, 결과는 F03·F04와 같은 jsonb 모양)
--   notification_outbox_admin_list(p_actor_id, p_status, p_limit)   목록 + 상태별 개수
--   notification_outbox_admin_cancel(p_actor_id, p_id, p_reason)    보낼 차례 알림 취소(사유 필수)
--
-- 덧붙임(F04 R2 재검수 살펴볼 점, msg_a3312b061a1a): 주문·입금·환불·알림 표는 표 전체 비우기(truncate)도 막는다.
--   줄 단위 보호 트리거는 truncate에 걸리지 않아 소유자 권한 SQL 실수로 기록이 통째로 사라질 수 있었다.
--   문장 단위 before truncate 트리거(자료실·배포 표와 같은 모양). orders를 cascade로 비우면 딸린 표의 트리거도 걸린다.
--
-- R2(검수 TEST-BE-F05-OUTBOX-QA, 배정 msg_e61e374f0a63): 알림 쓰기 실패가 돈 처리를 막지 않는다.
--   대기열 쓰기(notification_enqueue)와 주문·캠페인 알림 트리거 본문을 begin … exception으로 감싸, 어떤 오류여도
--   입금 확인·환불·취소·만료·미달 처리는 끝까지 간다. 대신 못 쌓은 사실은 notification_failures에 남긴다
--   (사건 키·종류·주문·캠페인 번호·오류 코드·제약 이름만, 연락처·payload·오류 문장 원문 없음, 같은 사건 키는 한 번만).
--   관리자 목록에 실패 개수와 최근 실패가 보인다. 원자성(알림이 절대 안 빠짐)보다 돈 처리를 앞세운 선택이다.
--
-- 되돌리기: 트리거(orders·campaigns 알림, 대기열·실패 기록 보호, truncate 막기 5개)와 함수, 표 notification_outbox·notification_failures를 지운다.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. 돈·알림 기록 표 전체 비우기 막기
-- ---------------------------------------------------------------------
create or replace function public.participation_no_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'PARTICIPATION_TRUNCATE_FORBIDDEN: %', tg_table_name using errcode = '42501';
end;
$$;

create trigger orders_no_truncate before truncate on public.orders
  for each statement execute function public.participation_no_truncate();
create trigger payment_records_no_truncate before truncate on public.payment_records
  for each statement execute function public.participation_no_truncate();
create trigger refunds_no_truncate before truncate on public.refunds
  for each statement execute function public.participation_no_truncate();

create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,   -- 쌓인 순서(발송기는 이 순서로 보냄)
  event_key text not null unique check (char_length(event_key) between 1 and 200),
  kind text not null check (kind in (
    'member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected',
    'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed',
    'member.refund_rejected', 'member.goal_reached',
    'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached',
    'admin.campaign_cancelled'
  )),
  audience text not null check (audience in ('member', 'admins')),
  recipient_user_id uuid,
  order_id uuid,
  campaign_id uuid,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 500),
  constraint notification_outbox_audience_recipient check (
    (audience = 'member' and recipient_user_id is not null) or (audience = 'admins' and recipient_user_id is null)
  ),
  constraint notification_outbox_kind_audience check (split_part(kind, '.', 1) = case audience when 'member' then 'member' else 'admin' end),
  constraint notification_outbox_sent_fields check (status <> 'sent' or sent_at is not null),
  constraint notification_outbox_cancel_fields check (
    status <> 'cancelled' or (cancelled_at is not null and cancel_reason is not null)
  )
);

create index notification_outbox_status_seq on public.notification_outbox (status, seq);
create index notification_outbox_order on public.notification_outbox (order_id);

alter table public.notification_outbox enable row level security;
revoke all on table public.notification_outbox from public, anon, authenticated, service_role;
grant select on table public.notification_outbox to service_role;

-- ---------------------------------------------------------------------
-- 대기열 보호
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notification_outbox rows cannot be deleted' using errcode = 'check_violation';
  end if;
  if row(new.id, new.seq, new.event_key, new.kind, new.audience, new.recipient_user_id, new.order_id, new.campaign_id, new.payload, new.created_at)
     is distinct from
     row(old.id, old.seq, old.event_key, old.kind, old.audience, old.recipient_user_id, old.order_id, old.campaign_id, old.payload, old.created_at) then
    raise exception 'notification_outbox content is immutable' using errcode = 'check_violation';
  end if;
  if old.status in ('sent', 'cancelled') and row(new.*) is distinct from row(old.*) then
    raise exception 'notification_outbox % is terminal', old.status using errcode = 'check_violation';
  end if;
  if new.status <> old.status and not (
       (old.status = 'pending' and new.status in ('sent', 'failed', 'cancelled'))
       or (old.status = 'failed' and new.status in ('pending', 'cancelled'))) then
    raise exception 'notification_outbox status % -> % not allowed', old.status, new.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger notification_outbox_guard before update or delete on public.notification_outbox
  for each row execute function public.notification_outbox_guard();
create trigger notification_outbox_no_truncate before truncate on public.notification_outbox
  for each statement execute function public.participation_no_truncate();

-- ---------------------------------------------------------------------
-- R2: 알림을 못 쌓은 기록(돈 처리는 계속 가고, 못 쌓은 사실만 남김)
--   연락처·payload·오류 문장 원문은 담지 않는다(오류 문장에 행 값이 들어갈 수 있음). 오류 코드와 제약 이름만.
--   같은 사건 키는 한 번만(다시 불러도 늘지 않음).
-- ---------------------------------------------------------------------
create table public.notification_failures (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  event_key text not null unique check (char_length(event_key) between 1 and 200),
  kind text check (kind is null or char_length(kind) <= 100),
  order_id uuid,
  campaign_id uuid,
  error_code text not null check (char_length(error_code) <= 10),
  constraint_name text check (constraint_name is null or char_length(constraint_name) <= 100),
  created_at timestamptz not null default now()
);

alter table public.notification_failures enable row level security;
revoke all on table public.notification_failures from public, anon, authenticated, service_role;
grant select on table public.notification_failures to service_role;

create or replace function public.notification_failures_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'notification_failures rows are append-only' using errcode = 'check_violation';
end;
$$;

create trigger notification_failures_guard before update or delete on public.notification_failures
  for each row execute function public.notification_failures_guard();
create trigger notification_failures_no_truncate before truncate on public.notification_failures
  for each statement execute function public.participation_no_truncate();

-- 실패 기록 남기기. 이것마저 실패하면 경고만 내고 원래 처리는 계속한다(돈 처리 우선).
create or replace function public.notification_record_failure(
  p_event_key text,
  p_kind text,
  p_order_id uuid,
  p_campaign_id uuid,
  p_error_code text,
  p_constraint text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  insert into public.notification_failures (event_key, kind, order_id, campaign_id, error_code, constraint_name)
  values (left(coalesce(p_event_key, 'unknown'), 200), left(p_kind, 100), p_order_id, p_campaign_id,
          left(coalesce(p_error_code, 'XXXXX'), 10), left(p_constraint, 100))
  on conflict (event_key) do nothing;
exception when others then
  raise warning 'notification failure could not be recorded (%)', sqlstate;
end;
$$;

-- ---------------------------------------------------------------------
-- 쌓기 도움 함수(같은 event_key는 조용히 건너뜀). R2: 어떤 오류가 나도 원래 처리를 막지 않고 실패 기록을 남긴다.
-- ---------------------------------------------------------------------
create or replace function public.notification_enqueue(
  p_event_key text,
  p_kind text,
  p_recipient uuid,
  p_order_id uuid,
  p_campaign_id uuid,
  p_payload jsonb
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_constraint text;
begin
  insert into public.notification_outbox (event_key, kind, audience, recipient_user_id, order_id, campaign_id, payload)
  values (p_event_key, p_kind, case when p_kind like 'member.%' then 'member' else 'admins' end,
          case when p_kind like 'member.%' then p_recipient else null end, p_order_id, p_campaign_id, coalesce(p_payload, '{}'::jsonb))
  on conflict (event_key) do nothing;
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  perform public.notification_record_failure(p_event_key, p_kind, p_order_id, p_campaign_id, v_state, nullif(v_constraint, ''));
end;
$$;

-- ---------------------------------------------------------------------
-- 주문 알림 트리거
-- ---------------------------------------------------------------------
create or replace function public.orders_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base jsonb;
  v_suffix text;
  v_refund bigint;
  v_state text;
  v_constraint text;
begin
  v_base := jsonb_build_object('order_id', new.id, 'campaign_id', new.campaign_id, 'quantity', new.quantity,
    'total_krw', new.total_krw, 'order_status', new.order_status, 'payment_status', new.payment_status,
    'refund_status', new.refund_status, 'version', new.version);

  if tg_op = 'INSERT' then
    perform public.notification_enqueue('member.order_applied:' || new.id, 'member.order_applied', new.user_id, new.id,
      new.campaign_id, v_base || jsonb_build_object('expires_at', new.expires_at));
    return null;
  end if;

  v_suffix := ':' || new.id || ':v' || new.version;

  if new.payment_status is distinct from old.payment_status then
    if new.payment_status = 'reported' then
      perform public.notification_enqueue('admin.payment_reported' || v_suffix, 'admin.payment_reported', null, new.id, new.campaign_id, v_base);
    elsif new.payment_status = 'verified' then
      perform public.notification_enqueue('member.payment_verified' || v_suffix, 'member.payment_verified', new.user_id, new.id, new.campaign_id,
        v_base || jsonb_build_object('received_total_krw', public.participation_received_krw(new.id)));
    elsif new.payment_status = 'mismatch' then
      v_base := v_base || jsonb_build_object('received_total_krw', public.participation_received_krw(new.id));
      perform public.notification_enqueue('member.payment_mismatch' || v_suffix, 'member.payment_mismatch', new.user_id, new.id, new.campaign_id, v_base);
      perform public.notification_enqueue('admin.payment_mismatch' || v_suffix, 'admin.payment_mismatch', null, new.id, new.campaign_id, v_base);
    elsif new.payment_status = 'unpaid' and old.payment_status = 'reported' then
      perform public.notification_enqueue('member.payment_report_rejected' || v_suffix, 'member.payment_report_rejected', new.user_id, new.id,
        new.campaign_id, v_base);
    end if;
  end if;

  if new.order_status is distinct from old.order_status then
    if new.order_status = 'cancelled' then
      perform public.notification_enqueue('member.order_cancelled' || v_suffix, 'member.order_cancelled', new.user_id, new.id, new.campaign_id, v_base);
    elsif new.order_status = 'expired' then
      perform public.notification_enqueue('member.order_expired' || v_suffix, 'member.order_expired', new.user_id, new.id, new.campaign_id, v_base);
    elsif new.order_status = 'cancellation_requested' then
      perform public.notification_enqueue('admin.cancellation_requested' || v_suffix, 'admin.cancellation_requested', null, new.id,
        new.campaign_id, v_base);
    end if;
  end if;

  if new.refund_status is distinct from old.refund_status and new.refund_status in ('requested', 'completed', 'rejected') then
    select r.amount_krw into v_refund from public.refunds r where r.order_id = new.id order by r.created_at desc, r.id desc limit 1;
    perform public.notification_enqueue('member.refund_' || new.refund_status || v_suffix, 'member.refund_' || new.refund_status,
      new.user_id, new.id, new.campaign_id, v_base || jsonb_build_object('refund_amount_krw', v_refund));
  end if;
  return null;
exception when others then
  -- R2: 알림 만들기 중 어떤 오류도 주문 처리를 막지 않는다. 못 쌓은 사실만 남긴다.
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  perform public.notification_record_failure('trigger.orders_notify:' || new.id || ':v' || new.version, null, new.id, new.campaign_id,
    v_state, nullif(v_constraint, ''));
  return null;
end;
$$;

create trigger orders_notify after insert or update on public.orders
  for each row execute function public.orders_notify();

-- ---------------------------------------------------------------------
-- 캠페인 알림 트리거: 목표 첫 달성(관리자 + 진행 중 신청 회원 각각), 모집 취소(관리자)
-- ---------------------------------------------------------------------
create or replace function public.campaigns_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_state text;
  v_constraint text;
  v_user uuid;
begin
  v_payload := jsonb_build_object('campaign_id', new.id, 'min_goal_qty', new.min_goal_qty, 'recruitment_status', new.recruitment_status);
  if old.goal_first_reached_at is null and new.goal_first_reached_at is not null then
    perform public.notification_enqueue('admin.goal_reached:' || new.id, 'admin.goal_reached', null, null, new.id, v_payload);
    for v_user in
      select distinct o.user_id from public.orders o
      where o.campaign_id = new.id and o.order_status in ('active', 'cancellation_requested')
      order by o.user_id
    loop
      perform public.notification_enqueue('member.goal_reached:' || new.id || ':' || v_user, 'member.goal_reached', v_user, null, new.id, v_payload);
    end loop;
  end if;
  if new.recruitment_status = 'cancelled' and old.recruitment_status is distinct from 'cancelled' then
    perform public.notification_enqueue('admin.campaign_cancelled:' || new.id, 'admin.campaign_cancelled', null, null, new.id, v_payload);
  end if;
  return null;
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  perform public.notification_record_failure('trigger.campaigns_notify:' || new.id || ':' || coalesce(new.goal_first_reached_at::text, '-')
    || ':' || new.recruitment_status, null, null, new.id, v_state, nullif(v_constraint, ''));
  return null;
end;
$$;

create trigger campaigns_notify after update of goal_first_reached_at, recruitment_status on public.campaigns
  for each row execute function public.campaigns_notify();

-- ---------------------------------------------------------------------
-- 관리자 목록
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_admin_list(
  p_actor_id uuid,
  p_status text default 'pending',
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  if (p_status is not null and p_status not in ('pending', 'sent', 'failed', 'cancelled'))
     or p_limit is null or p_limit < 1 or p_limit > 500 then
    return public.participation_result('INVALID_INPUT', '상태(pending·sent·failed·cancelled 또는 전체)와 개수(1~500)를 확인해 주세요.');
  end if;
  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', n.id, 'seq', n.seq, 'kind', n.kind, 'audience', n.audience, 'recipient_user_id', n.recipient_user_id,
          'recipient_name', p.display_name, 'order_id', n.order_id, 'campaign_id', n.campaign_id, 'payload', n.payload,
          'status', n.status, 'attempts', n.attempts, 'created_at', n.created_at, 'sent_at', n.sent_at,
          'cancelled_at', n.cancelled_at, 'cancel_reason', n.cancel_reason
        ) order by n.seq)
        from (
          select * from public.notification_outbox x
          where p_status is null or x.status = p_status
          order by x.seq
          limit p_limit
        ) n
        left join public.profiles p on p.id = n.recipient_user_id
      ), '[]'::jsonb),
      'counts', (
        select jsonb_build_object(
          'pending', count(*) filter (where x.status = 'pending'),
          'sent', count(*) filter (where x.status = 'sent'),
          'failed', count(*) filter (where x.status = 'failed'),
          'cancelled', count(*) filter (where x.status = 'cancelled'))
        from public.notification_outbox x
      ),
      'sending_enabled', false,
      -- R2: 못 쌓은 알림(최근 50개, 쌓인 순서 거꾸로)과 전체 개수
      'failures_total', (select count(*) from public.notification_failures),
      'failures', coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'event_key', f.event_key, 'kind', f.kind, 'order_id', f.order_id,
          'campaign_id', f.campaign_id, 'error_code', f.error_code, 'constraint_name', f.constraint_name, 'created_at', f.created_at)
          order by f.seq desc)
        from (select * from public.notification_failures x order by x.seq desc limit 50) f
      ), '[]'::jsonb)
    ));
end;
$$;

-- ---------------------------------------------------------------------
-- 관리자 알림 취소(보낼 차례·실패 알림만, 사유 필수)
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_admin_cancel(p_actor_id uuid, p_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_row public.notification_outbox%rowtype;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_id is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '알림 번호와 취소 사유(1~500자)가 필요합니다.');
  end if;
  select * into v_row from public.notification_outbox n where n.id = p_id for update;
  if not found then
    return public.participation_result('INVALID_INPUT', '알림을 찾을 수 없습니다.');
  end if;
  if v_row.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'code', null, 'message', '이미 취소한 알림입니다.', 'replay', true, 'order', null,
      'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status));
  end if;
  if v_row.status not in ('pending', 'failed') then
    return public.participation_result('INVALID_TRANSITION', '이미 보낸 알림은 취소할 수 없습니다.');
  end if;
  update public.notification_outbox n
  set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_id, cancel_reason = v_reason
  where n.id = p_id
  returning * into v_row;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'notification.cancel', 'notification', p_id::text, v_reason, jsonb_build_object('kind', v_row.kind));
  return jsonb_build_object('ok', true, 'code', null, 'message', '알림을 취소했습니다.', 'replay', false, 'order', null,
    'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status));
end;
$$;

-- ---------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------
revoke all on function public.participation_no_truncate() from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_guard() from public, anon, authenticated, service_role;
revoke all on function public.notification_failures_guard() from public, anon, authenticated, service_role;
revoke all on function public.notification_record_failure(text, text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.notification_enqueue(text, text, uuid, uuid, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.orders_notify() from public, anon, authenticated, service_role;
revoke all on function public.campaigns_notify() from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_list(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_cancel(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.notification_outbox_admin_list(uuid, text, integer) to service_role;
grant execute on function public.notification_outbox_admin_cancel(uuid, uuid, text) to service_role;
-- <<<<< 5/5 20261209160000_participation_notification_outbox.sql 끝

commit;
