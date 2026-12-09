/**
 * 참여 정책 값 (주인님 결정 DEC-002·DEC-003, 2026-12-09 "추천대로").
 * 근거: handoff/workspace/.ai/decisions/DEC-002-003-PAYMENT-POLICY-20261209.md
 * DB 값(supabase/migrations/20261209140000_participation_policy_values.sql)과 같아야 한다(시험으로 대조).
 *
 * 정책 값이 정해졌어도 실거래는 서버 환경 변수 TRANSACTIONS_ENABLED=on(기본 꺼짐)을 넣기 전까지 꺼져 있다(켜기 승인 12-09, 점검표 뒤 켬).
 */
export const PARTICIPATION_POLICY = Object.freeze({
  /** 회원이 신청 때 동의하는 정책 버전(신청 함수가 같은 값을 요구) */
  version: "dec002-003-20261209",
  decisionRef: "DEC-002-003-PAYMENT-POLICY-20261209",
  /** 결정 1: 계좌 입금 뒤 관리자가 확인(카드 결제 대행 안 씀) */
  paymentMethod: "manual_bank_transfer",
  /** 결정 2: 수수료 10%(만분율 1000), 판매자 정산에서 뗌. 구매자는 책값(+배송비)만 낸다 */
  feeRateBp: 1000,
  feePayer: "seller",
  /** 결정 3: 신청으로 수량을 먼저 잡고 정해진 시간 안에 입금 */
  paymentOrder: "apply_then_pay",
  /** 결정 4: 목표 달성은 입금이 확인된 수량으로 센다 */
  goalBasis: "verified",
  /** 결정 5: 신청 뒤 입금을 72시간 기다린다(지나면 신청이 풀리고 수량이 돌아옴) */
  reservationTtlHours: 72,
  /** 결정 6: 입금 기한은 모집 마감과 같다 */
  paymentDeadline: "closes_at",
  /** 결정 7: 1인 상한은 캠페인마다 관리자가 정하고, 비우면 5권 */
  perUserLimitDefault: 5,
  /** 결정 8: 목표에 못 미치면 입금한 분께 전액 환불 */
  shortfallAction: "refund_all",
} as const);

export type ParticipationPolicy = typeof PARTICIPATION_POLICY;
