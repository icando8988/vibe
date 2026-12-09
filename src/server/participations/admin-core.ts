/**
 * F04 관리자 입금·환불 서버 계약(순수 로직, BE-F04-PAYMENT-REFUND).
 * DB 함수 participation_admin_*(service_role 전용)을 부르고 결과 모양을 검사한다.
 *
 * - deps.enabled가 false(= TRANSACTIONS_ENABLED 상수)면 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다.
 * - actorId는 부르는 쪽이 검증된 관리자 세션(getViewer, admin + approved)에서 꺼내 넘긴다. DB도 다시 확인한다.
 * - 계좌번호 같은 금융 원문은 받지 않는다. 대사 참조·지급 참조는 내부 메모 번호(100자 이하).
 */
import {
  callRpcData,
  disabled,
  failure,
  isDomainCode,
  isRecord,
  parseOrder,
  UNAVAILABLE,
  UUID,
  type ParticipationDeps,
  type ParticipationOrder,
  type ParticipationOutcome,
} from "./core";

type Failure = Extract<ParticipationOutcome, { ok: false }>;

export type AdminOutcome =
  | { ok: true; replay: boolean; message: string; order: ParticipationOrder | null; detail: Record<string, unknown> | null }
  | Failure;

export type RefundStep = "start" | "complete" | "reject";

const MAX_AMOUNT_KRW = 100_000_000;

/** 관리자 함수 결과 검사. 성공인데 주문이 없을 수 있다(미달 처리, 목록). */
export function parseAdminResult(raw: unknown): AdminOutcome {
  if (!isRecord(raw) || typeof raw.ok !== "boolean" || typeof raw.message !== "string") {
    return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  }
  const order = parseOrder(raw.order);
  if (order === undefined) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  const detail = isRecord(raw.detail) ? raw.detail : null;
  if (raw.ok) {
    if (raw.code !== null) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
    return { ok: true, replay: raw.replay === true, message: raw.message, order, detail };
  }
  if (!isDomainCode(raw.code)) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  return failure(raw.code, raw.message, order, detail) as Failure;
}

async function call(deps: ParticipationDeps, fn: string, args: Record<string, unknown>): Promise<AdminOutcome> {
  const r = await callRpcData(deps, fn, args);
  return "data" in r ? parseAdminResult(r.data) : (r as Failure);
}

const bad = (message: string) => failure("INVALID_INPUT", message) as Failure;
const validVersion = (v: number) => Number.isSafeInteger(v) && v >= 1;
const trimOrNull = (v: string | null | undefined) => {
  const t = typeof v === "string" ? v.trim() : "";
  return t === "" ? null : t;
};

interface OrderTarget {
  actorId: string;
  orderId: string;
  expectedVersion: number;
}

function checkTarget(t: OrderTarget): Failure | null {
  if (!UUID.test(t.actorId) || !UUID.test(t.orderId) || !validVersion(t.expectedVersion)) {
    return bad("처리 정보가 올바르지 않습니다.");
  }
  return null;
}

export async function verifyPayment(
  deps: ParticipationDeps,
  input: OrderTarget & { receivedKrw: number; reconciliationRef?: string | null },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  if (!Number.isSafeInteger(input.receivedKrw) || input.receivedKrw < 0 || input.receivedKrw > MAX_AMOUNT_KRW) {
    return failure("INVALID_AMOUNT", "받은 금액은 0원 이상 1억 원 이하의 정수여야 합니다.") as Failure;
  }
  const ref = trimOrNull(input.reconciliationRef);
  if (ref !== null && ref.length > 100) return bad("대사 참조는 100자까지 쓸 수 있습니다.");
  return call(deps, "participation_admin_verify_payment", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_received_krw: input.receivedKrw,
    p_reconciliation_ref: ref,
  });
}

export async function rejectReport(deps: ParticipationDeps, input: OrderTarget & { reason: string }): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  const reason = trimOrNull(input.reason);
  if (reason === null || reason.length > 500) return bad("반려 사유(1~500자)가 필요합니다.");
  return call(deps, "participation_admin_reject_report", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_reason: reason,
  });
}

export async function cancelOrder(deps: ParticipationDeps, input: OrderTarget & { reason: string }): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  const reason = trimOrNull(input.reason);
  if (reason === null || reason.length > 1000) return bad("취소 사유(1~1000자)가 필요합니다.");
  return call(deps, "participation_admin_cancel_order", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_reason: reason,
  });
}

export async function refundStep(
  deps: ParticipationDeps,
  input: OrderTarget & { step: RefundStep; payoutRef?: string | null; note?: string | null },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  if (input.step !== "start" && input.step !== "complete" && input.step !== "reject") return bad("환불 단계가 올바르지 않습니다.");
  const payout = trimOrNull(input.payoutRef);
  const note = trimOrNull(input.note);
  if ((payout !== null && payout.length > 100) || (note !== null && note.length > 1000)) {
    return bad("지급 참조는 100자, 메모는 1000자까지 쓸 수 있습니다.");
  }
  if (input.step === "complete" && payout === null) return bad("환불 완료에는 지급 참조가 필요합니다.");
  if (input.step === "reject" && note === null) return bad("환불 반려에는 사유가 필요합니다.");
  return call(deps, "participation_admin_refund_step", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_step: input.step,
    p_payout_ref: payout,
    p_note: note,
  });
}

export async function closeShortfall(
  deps: ParticipationDeps,
  input: { actorId: string; campaignId: string; reason: string },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId) || !UUID.test(input.campaignId)) return bad("처리 정보가 올바르지 않습니다.");
  const reason = trimOrNull(input.reason);
  if (reason === null || reason.length > 1000) return bad("사유(1~1000자)가 필요합니다.");
  return call(deps, "participation_admin_close_shortfall", {
    p_actor_id: input.actorId,
    p_campaign_id: input.campaignId,
    p_reason: reason,
  });
}

export async function listOrders(deps: ParticipationDeps, input: { actorId: string; campaignId: string }): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId) || !UUID.test(input.campaignId)) return bad("처리 정보가 올바르지 않습니다.");
  return call(deps, "participation_admin_list_orders", { p_actor_id: input.actorId, p_campaign_id: input.campaignId });
}
