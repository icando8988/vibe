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
