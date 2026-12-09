/**
 * F03 참여·취소 서버 계약(순수 로직, BE-F03-JOIN-CANCEL-QTY-ON-0B74901F).
 * DB 함수 public.participation_apply / participation_cancel(service_role 전용)을 부르고 결과 모양을 검사한다.
 *
 * - deps.enabled가 false(= 실거래 스위치 꺼짐, 환경 변수 TRANSACTIONS_ENABLED가 on이 아님)면 입력을 보지도 않고 TRANSACTIONS_DISABLED를 돌려준다.
 *   DB 연결도 만들지 않는다.
 * - userId는 부르는 쪽이 검증된 세션(getViewer)에서 꺼내 넘긴다. 화면 입력의 사용자 번호를 쓰지 않는다.
 * - DB 오류 원문은 화면에 내보내지 않는다.
 */
import { DOMAIN_ERROR_CODES, httpStatusFor, type DomainErrorCode } from "@/lib/domain/errors";
import { isValidIdempotencyKey } from "@/lib/domain/input";

export interface ParticipationOrder {
  id: string;
  campaignId: string;
  quantity: number;
  totalKrw: number;
  orderStatus: string;
  paymentStatus: string;
  expiresAt: string | null;
  version: number;
}

export type ParticipationOutcome =
  | { ok: true; replay: boolean; message: string; order: ParticipationOrder }
  | {
      ok: false;
      code: DomainErrorCode;
      status: number;
      message: string;
      order: ParticipationOrder | null;
      detail: Record<string, unknown> | null;
    };

export interface RpcLike {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ParticipationDeps {
  /** 실거래 스위치(환경 변수 TRANSACTIONS_ENABLED=on). false면 아무 것도 부르지 않는다. 부를 때마다 읽는다(getter). */
  enabled: boolean;
  getClient: () => RpcLike | null;
  /**
   * 즉시 끄기 DB 스위치(R2). 있으면 DB 함수를 부르기 전마다 확인하고, false면 TRANSACTIONS_DISABLED.
   * 확인 자체가 실패하면(함수 없음·연결 오류) NOT_CONFIGURED로 닫는다. 서비스 배선(service.ts)이 채운다.
   */
  liveCheck?: (client: RpcLike) => Promise<boolean>;
}

export interface ApplyInput {
  userId: string;
  campaignId: string;
  quantity: number;
  idempotencyKey: string;
  /** 회원이 신청 화면에서 본(동의한) 정책 버전 */
  policyVersion: string;
}

export interface CancelInput {
  userId: string;
  orderId: string;
  /** 화면이 본 주문 version */
  expectedVersion: number;
  reason?: string | null;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POLICY_VERSION = /^[A-Za-z0-9._-]{1,64}$/;
export const UNAVAILABLE = "지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요.";

export function failure(
  code: DomainErrorCode,
  message: string,
  order: ParticipationOrder | null = null,
  detail: Record<string, unknown> | null = null,
): ParticipationOutcome {
  return { ok: false, code, status: httpStatusFor(code), message, order, detail };
}

export const isDomainCode = (v: unknown): v is DomainErrorCode =>
  typeof v === "string" && (DOMAIN_ERROR_CODES as readonly string[]).includes(v);

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseOrder(raw: unknown): ParticipationOrder | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) return undefined;
  const { id, campaign_id, quantity, total_krw, order_status, payment_status, expires_at, version } = raw;
  if (
    typeof id !== "string" ||
    typeof campaign_id !== "string" ||
    !Number.isSafeInteger(quantity) ||
    !Number.isSafeInteger(total_krw) ||
    typeof order_status !== "string" ||
    typeof payment_status !== "string" ||
    !(expires_at === null || typeof expires_at === "string") ||
    !Number.isSafeInteger(version)
  ) {
    return undefined;
  }
  return {
    id,
    campaignId: campaign_id,
    quantity: quantity as number,
    totalKrw: total_krw as number,
    orderStatus: order_status,
    paymentStatus: payment_status,
    expiresAt: expires_at,
    version: version as number,
  };
}

/** DB 함수가 돌려준 jsonb를 검사한다. 모양이 다르면 실패로 본다(성공으로 꾸미지 않음). */
export function parseParticipationResult(raw: unknown): ParticipationOutcome {
  if (!isRecord(raw) || typeof raw.ok !== "boolean" || typeof raw.message !== "string") {
    return failure("NOT_CONFIGURED", UNAVAILABLE);
  }
  const order = parseOrder(raw.order);
  if (order === undefined) return failure("NOT_CONFIGURED", UNAVAILABLE);
  const detail = isRecord(raw.detail) ? raw.detail : null;
  if (raw.ok) {
    if (raw.code !== null || order === null) return failure("NOT_CONFIGURED", UNAVAILABLE);
    return { ok: true, replay: raw.replay === true, message: raw.message, order };
  }
  if (!isDomainCode(raw.code)) return failure("NOT_CONFIGURED", UNAVAILABLE);
  return failure(raw.code, raw.message, order, detail);
}

export const disabled = () =>
  failure("TRANSACTIONS_DISABLED", "지금은 신청을 받지 않습니다. 참여 정책과 인증이 준비되면 안내합니다.");

/**
 * DB 함수 부르기. opts.skipLiveCheck: 스위치·계좌 관리처럼 실거래가 꺼져 있어도 해야 하는 관리자 설정만 true.
 */
export async function callRpcData(
  deps: ParticipationDeps,
  fn: string,
  args: Record<string, unknown>,
  opts: { skipLiveCheck?: boolean } = {},
): Promise<{ ok: true; data: unknown } | ParticipationOutcome> {
  const client = deps.getClient();
  if (!client) return failure("NOT_CONFIGURED", UNAVAILABLE);
  if (deps.liveCheck && !opts.skipLiveCheck) {
    let live: boolean;
    try {
      live = await deps.liveCheck(client);
    } catch {
      return failure("NOT_CONFIGURED", UNAVAILABLE);
    }
    if (!live) return disabled();
  }
  try {
    const { data, error } = await client.rpc(fn, args);
    if (error) return failure("NOT_CONFIGURED", UNAVAILABLE);
    return { ok: true, data };
  } catch {
    return failure("NOT_CONFIGURED", UNAVAILABLE);
  }
}

async function callRpc(deps: ParticipationDeps, fn: string, args: Record<string, unknown>): Promise<ParticipationOutcome> {
  const r = await callRpcData(deps, fn, args);
  return "data" in r ? parseParticipationResult(r.data) : r;
}


export async function applyParticipation(deps: ParticipationDeps, input: ApplyInput): Promise<ParticipationOutcome> {
  if (!deps.enabled) return disabled();
  if (!UUID.test(input.userId) || !UUID.test(input.campaignId)) {
    return failure("INVALID_INPUT", "신청 정보가 올바르지 않습니다.");
  }
  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
    return failure("INVALID_QUANTITY", "수량은 1 이상의 정수여야 합니다.");
  }
  if (!isValidIdempotencyKey(input.idempotencyKey) || !POLICY_VERSION.test(input.policyVersion)) {
    return failure("INVALID_INPUT", "신청 정보가 올바르지 않습니다.");
  }
  return callRpc(deps, "participation_apply", {
    p_user_id: input.userId,
    p_campaign_id: input.campaignId,
    p_quantity: input.quantity,
    p_idempotency_key: input.idempotencyKey,
    p_policy_version: input.policyVersion,
  });
}

export async function cancelParticipation(deps: ParticipationDeps, input: CancelInput): Promise<ParticipationOutcome> {
  if (!deps.enabled) return disabled();
  if (!UUID.test(input.userId) || !UUID.test(input.orderId)) {
    return failure("INVALID_INPUT", "취소 정보가 올바르지 않습니다.");
  }
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    return failure("INVALID_INPUT", "취소 정보가 올바르지 않습니다.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length > 500) return failure("INVALID_INPUT", "취소 사유는 500자까지 쓸 수 있습니다.");
  return callRpc(deps, "participation_cancel", {
    p_user_id: input.userId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_reason: reason === "" ? null : reason,
  });
}

export interface ReportPaymentInput {
  userId: string;
  orderId: string;
  expectedVersion: number;
  /** 회원 메모(예: 보낸 사람 이름). 계좌번호 같은 금융 원문은 받지 않는다. */
  memberNote?: string | null;
}

/** 회원 "입금했어요"(관리자 확인 요청). 입금 완료가 아니다. */
export async function reportPayment(deps: ParticipationDeps, input: ReportPaymentInput): Promise<ParticipationOutcome> {
  if (!deps.enabled) return disabled();
  if (!UUID.test(input.userId) || !UUID.test(input.orderId)) {
    return failure("INVALID_INPUT", "입금 확인 요청 정보가 올바르지 않습니다.");
  }
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    return failure("INVALID_INPUT", "입금 확인 요청 정보가 올바르지 않습니다.");
  }
  const note = typeof input.memberNote === "string" ? input.memberNote.trim() : "";
  if (note.length > 200) return failure("INVALID_INPUT", "메모는 200자까지 쓸 수 있습니다.");
  return callRpc(deps, "participation_report_payment", {
    p_user_id: input.userId,
    p_order_id: input.orderId,
    p_expected_version: input.expectedVersion,
    p_member_note: note === "" ? null : note,
  });
}

export type MemberOrdersOutcome =
  | { ok: true; message: string; items: Record<string, unknown>[] }
  | Extract<ParticipationOutcome, { ok: false }>;

/** DB participation_member_orders 결과 검사. items의 각 행은 id(문자열)가 있어야 한다. */
export function parseMemberOrders(raw: unknown): MemberOrdersOutcome {
  const bad = failure("NOT_CONFIGURED", UNAVAILABLE) as Extract<ParticipationOutcome, { ok: false }>;
  if (!isRecord(raw) || typeof raw.ok !== "boolean" || typeof raw.message !== "string") return bad;
  if (!raw.ok) {
    if (!isDomainCode(raw.code)) return bad;
    return failure(raw.code, raw.message, null, isRecord(raw.detail) ? raw.detail : null) as Extract<ParticipationOutcome, { ok: false }>;
  }
  const items = isRecord(raw.detail) ? raw.detail.items : undefined;
  if (!Array.isArray(items) || !items.every((x) => isRecord(x) && typeof x.id === "string")) return bad;
  return { ok: true, message: raw.message, items: items as Record<string, unknown>[] };
}

/** 회원 본인 신청 목록(orderId 없음) 또는 한 건(orderId). userId는 검증된 세션에서 꺼낸 값. */
export async function listMyParticipations(
  deps: ParticipationDeps,
  input: { userId: string; orderId?: string | null },
): Promise<MemberOrdersOutcome> {
  if (!deps.enabled) return disabled() as Extract<ParticipationOutcome, { ok: false }>;
  const orderId = input.orderId ?? null;
  if (!UUID.test(input.userId) || (orderId !== null && !UUID.test(orderId))) {
    return failure("INVALID_INPUT", "조회 정보가 올바르지 않습니다.") as Extract<ParticipationOutcome, { ok: false }>;
  }
  const r = await callRpcData(deps, "participation_member_orders", { p_user_id: input.userId, p_order_id: orderId });
  return "data" in r ? parseMemberOrders(r.data) : (r as Extract<ParticipationOutcome, { ok: false }>);
}
