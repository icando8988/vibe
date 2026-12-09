/**
 * F04 관리자 입금·환불 서버 계약(순수 로직, BE-F04-PAYMENT-REFUND).
 * DB 함수 participation_admin_*(service_role 전용)을 부르고 결과 모양을 검사한다.
 *
 * - deps.enabled가 false(= 실거래 스위치 꺼짐, 환경 변수 TRANSACTIONS_ENABLED가 on이 아님)면 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다.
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
  // ZERO-FIX: 0원 기록 막기(들어온 돈이 없으면 rejectReport). DB도 같은 검사.
  if (!Number.isSafeInteger(input.receivedKrw) || input.receivedKrw < 1 || input.receivedKrw > MAX_AMOUNT_KRW) {
    return failure("INVALID_AMOUNT", "받은 금액은 1원 이상 1억 원 이하의 정수여야 합니다. 들어온 돈이 없으면 입금 내역 없음으로 처리해 주세요.") as Failure;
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

/**
 * 입금 확인 요청 반려. reason은 내부용(감사 기록), memberMessage는 회원이 내 신청 화면에서 보는 문장(선택, 300자, R3).
 */
export async function rejectReport(
  deps: ParticipationDeps,
  input: OrderTarget & { reason: string; memberMessage?: string | null },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  const reason = trimOrNull(input.reason);
  if (reason === null || reason.length > 500) return bad("반려 사유(1~500자)가 필요합니다.");
  const memberMessage = trimOrNull(input.memberMessage);
  if (memberMessage !== null && memberMessage.length > 300) return bad("회원에게 보일 문장은 300자까지 쓸 수 있습니다.");
  return call(deps, "participation_admin_reject_report", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_reason: reason,
    // 있을 때만 보냄: R3 DB 적용 전에도 기존 반려(인자 4개)는 그대로 동작
    ...(memberMessage !== null ? { p_member_message: memberMessage } : {}),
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

/** R5(DEC 9): 반려 취소. 반려된 환불은 두고, 아직 돌려주지 않은 돈 전부로 새 환불을 접수한다. 사유 필수. */
export async function reopenRefund(deps: ParticipationDeps, input: OrderTarget & { reason: string }): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  const reason = trimOrNull(input.reason);
  if (reason === null || reason.length > 1000) return bad("반려 취소 사유(1~1000자)가 필요합니다.");
  return call(deps, "participation_admin_reopen_refund", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_reason: reason,
  });
}

/** R5(DEC 10): 환불 끝난 닫힌 주문에 늦게 온 돈을 기록하고 그 금액만큼 새 환불을 접수한다. 사유 필수. */
export async function recordLatePayment(
  deps: ParticipationDeps,
  input: OrderTarget & { receivedKrw: number; reason: string; reconciliationRef?: string | null },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const t = checkTarget(input);
  if (t) return t;
  if (!Number.isSafeInteger(input.receivedKrw) || input.receivedKrw < 1 || input.receivedKrw > MAX_AMOUNT_KRW) {
    return failure("INVALID_AMOUNT", "늦게 온 금액은 1원 이상 1억 원 이하의 정수여야 합니다.") as Failure;
  }
  const reason = trimOrNull(input.reason);
  if (reason === null || reason.length > 1000) return bad("사유(1~1000자)가 필요합니다.");
  const ref = trimOrNull(input.reconciliationRef);
  if (ref !== null && ref.length > 100) return bad("대사 참조는 100자까지 쓸 수 있습니다.");
  return call(deps, "participation_admin_record_late_payment", {
    p_actor_id: input.actorId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_received_krw: input.receivedKrw,
    p_reconciliation_ref: ref,
    p_reason: reason,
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

/** 관리자 첫 화면: 직접 판매 캠페인 목록과 현황 숫자(detail.campaigns, detail.totals, 알림 실패·대기 수). */
export async function listCampaigns(deps: ParticipationDeps, input: { actorId: string }): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId)) return bad("처리 정보가 올바르지 않습니다.");
  return call(deps, "participation_admin_list_campaigns", { p_actor_id: input.actorId });
}

/** 신청 목록 거르기 칩. todo = 처리할 일, problem = 문제(금액 다름·환불 반려). */
export const ORDER_FILTERS = ["all", "todo", "problem", "unpaid", "verified", "cancelled", "refund"] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];

const toIso = (v: string | Date | null | undefined): string | null | false => {
  if (v === null || v === undefined || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? false : d.toISOString();
};

/** 신청 목록 서버 거르기: 캠페인(없으면 전체)·칩·기간(from 포함, to 제외)·쪽 나누기. 최근 신청 순. */
export async function searchOrders(
  deps: ParticipationDeps,
  input: {
    actorId: string;
    campaignId?: string | null;
    filter?: OrderFilter;
    from?: string | Date | null;
    to?: string | Date | null;
    limit?: number;
    offset?: number;
  },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  const campaignId = input.campaignId ?? null;
  if (!UUID.test(input.actorId) || (campaignId !== null && !UUID.test(campaignId))) return bad("처리 정보가 올바르지 않습니다.");
  const filter = input.filter ?? "all";
  if (!ORDER_FILTERS.includes(filter)) return bad("거르기 이름이 올바르지 않습니다.");
  const from = toIso(input.from);
  const to = toIso(input.to);
  if (from === false || to === false || (from !== null && to !== null && from >= to)) return bad("기간을 확인해 주세요(시작 < 끝).");
  const limit = input.limit ?? 50;
  const offset = input.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return bad("한 쪽 개수는 1~200이어야 합니다.");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) return bad("건너뛰기는 0~100000이어야 합니다.");
  return call(deps, "participation_admin_search_orders", {
    p_actor_id: input.actorId,
    p_campaign_id: campaignId,
    p_filter: filter,
    p_from: from,
    p_to: to,
    p_limit: limit,
    p_offset: offset,
  });
}

// ---------------------------------------------------------------------
// R2 관리자 설정: 즉시 끄기 DB 스위치·입금 계좌. 실거래를 켜기 전에 계좌를 넣고, 꺼진 상태에서 다시 켜야 하므로
// 환경 변수·DB 스위치 확인 없이 부른다(DB 함수가 승인 관리자를 다시 확인, 사유·감사 기록·알림).
// ---------------------------------------------------------------------
async function callConfig(deps: ParticipationDeps, fn: string, args: Record<string, unknown>): Promise<AdminOutcome> {
  const r = await callRpcData(deps, fn, args, { skipLiveCheck: true });
  return "data" in r ? parseAdminResult(r.data) : (r as Failure);
}
const reasonOk = (reason: string | null) => reason !== null && reason.length <= 500;

/** 즉시 끄기 DB 스위치 상태. detail: { live_enabled, changed_at, changed_by_name, reason } */
export async function getLiveSwitch(deps: ParticipationDeps, input: { actorId: string }): Promise<AdminOutcome> {
  if (!UUID.test(input.actorId)) return bad("처리 정보가 올바르지 않습니다.");
  return callConfig(deps, "participation_admin_get_live_switch", { p_actor_id: input.actorId });
}

/** 즉시 끄기 DB 스위치 켜기·끄기. 끄면 바로(배포 없이) 모든 참여 처리가 멈춘다. 켜기는 환경 변수도 켜져 있어야 효과. */
export async function setLiveSwitch(
  deps: ParticipationDeps,
  input: { actorId: string; enabled: boolean; reason: string },
): Promise<AdminOutcome> {
  if (!UUID.test(input.actorId) || typeof input.enabled !== "boolean") return bad("처리 정보가 올바르지 않습니다.");
  const reason = trimOrNull(input.reason);
  if (!reasonOk(reason)) return bad("사유(1~500자)가 필요합니다.");
  return callConfig(deps, "participation_admin_set_live_switch", { p_actor_id: input.actorId, p_enabled: input.enabled, p_reason: reason });
}

/** 입금 계좌 목록(관리자는 전체 번호를 본다). detail: { items, default_id } */
export async function listBankAccounts(deps: ParticipationDeps, input: { actorId: string }): Promise<AdminOutcome> {
  if (!UUID.test(input.actorId)) return bad("처리 정보가 올바르지 않습니다.");
  return callConfig(deps, "participation_admin_list_bank_accounts", { p_actor_id: input.actorId });
}

const ACCOUNT_NUMBER = /^[0-9][0-9-]{4,38}[0-9]$/;

/** 입금 계좌 만들기(id 없음)·바꾸기(id). 기본으로 정하면 다른 기본은 풀린다. 계좌번호는 숫자·하이픈 6~40자(빈칸은 빼고 보냄). */
export async function saveBankAccount(
  deps: ParticipationDeps,
  input: {
    actorId: string;
    id?: string | null;
    bankName: string;
    accountNumber: string;
    holderName: string;
    isDefault: boolean;
    active: boolean;
    reason: string;
  },
): Promise<AdminOutcome> {
  const id = input.id ?? null;
  if (!UUID.test(input.actorId) || (id !== null && !UUID.test(id))) return bad("처리 정보가 올바르지 않습니다.");
  if (typeof input.isDefault !== "boolean" || typeof input.active !== "boolean") return bad("기본 계좌 여부와 사용 여부를 정해 주세요.");
  if (input.isDefault && !input.active) return bad("기본 계좌는 사용 중이어야 합니다.");
  const bankName = trimOrNull(input.bankName);
  const holderName = trimOrNull(input.holderName);
  if (bankName === null || bankName.length > 40 || holderName === null || holderName.length > 40) {
    return bad("은행 이름과 예금주는 1~40자로 적어 주세요.");
  }
  const accountNumber = typeof input.accountNumber === "string" ? input.accountNumber.replace(/\s/g, "") : "";
  if (!ACCOUNT_NUMBER.test(accountNumber) || accountNumber.includes("--")) {
    return bad("계좌번호는 숫자와 하이픈(-)으로 6~40자로 적어 주세요.");
  }
  const reason = trimOrNull(input.reason);
  if (!reasonOk(reason)) return bad("바꾸는 사유(1~500자)가 필요합니다.");
  return callConfig(deps, "participation_admin_save_bank_account", {
    p_actor_id: input.actorId,
    p_id: id,
    p_bank_name: bankName,
    p_account_number: accountNumber,
    p_holder_name: holderName,
    p_is_default: input.isDefault,
    p_active: input.active,
    p_reason: reason,
  });
}

/** 캠페인 입금 계좌 정하기. accountId가 비면 사이트 기본 계좌를 쓴다. */
export async function setCampaignAccount(
  deps: ParticipationDeps,
  input: { actorId: string; campaignId: string; accountId: string | null; reason: string },
): Promise<AdminOutcome> {
  if (!UUID.test(input.actorId) || !UUID.test(input.campaignId) || (input.accountId !== null && !UUID.test(input.accountId))) {
    return bad("처리 정보가 올바르지 않습니다.");
  }
  const reason = trimOrNull(input.reason);
  if (!reasonOk(reason)) return bad("바꾸는 사유(1~500자)가 필요합니다.");
  return callConfig(deps, "participation_admin_set_campaign_account", {
    p_actor_id: input.actorId,
    p_campaign_id: input.campaignId,
    p_account_id: input.accountId,
    p_reason: reason,
  });
}
