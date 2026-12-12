/**
 * F05 운영 알림 대기열 관리자 서버 계약(순수 로직, BE-F05-NOTIFICATION-OUTBOX).
 * DB 함수 notification_outbox_admin_*(service_role 전용)을 부르고 결과 모양을 검사한다.
 * - deps.enabled가 false(= 실거래 스위치 꺼짐, 환경 변수 TRANSACTIONS_ENABLED가 on이 아님)면 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다.
 * - 실제 발송은 없다(NOTIFICATION_SENDING_ENABLED = false, 발송기 없음).
 * - 12-12 Resend R3: 키 만료로 멈춘(보류) 알림은 일반 다시 보내기와 따로 처리한다(listResendHolds·resolveResendHold, Codex-master msg_e1a6e4cfac27).
 */
import { NOTIFICATION_STATUSES, type NotificationStatus } from "@/lib/domain/notification-kinds";
import { parseAdminResult, type AdminOutcome } from "@/server/participations/admin-core";
import { callRpcData, disabled, failure, UUID, type ParticipationDeps } from "@/server/participations/core";

type Failure = Extract<AdminOutcome, { ok: false }>;
const bad = (message: string) => failure("INVALID_INPUT", message) as Failure;

async function call(deps: ParticipationDeps, fn: string, args: Record<string, unknown>): Promise<AdminOutcome> {
  const r = await callRpcData(deps, fn, args);
  return "data" in r ? parseAdminResult(r.data) : (r as Failure);
}

export async function listOutbox(
  deps: ParticipationDeps,
  input: { actorId: string; status?: NotificationStatus | null; limit?: number },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId)) return bad("처리 정보가 올바르지 않습니다.");
  const status = input.status === undefined ? "pending" : input.status;
  if (status !== null && !NOTIFICATION_STATUSES.includes(status)) return bad("알림 상태가 올바르지 않습니다.");
  const limit = input.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) return bad("개수는 1~500이어야 합니다.");
  return call(deps, "notification_outbox_admin_list", { p_actor_id: input.actorId, p_status: status, p_limit: limit });
}

export async function cancelOutboxItem(
  deps: ParticipationDeps,
  input: { actorId: string; id: string; reason: string },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId) || !UUID.test(input.id)) return bad("처리 정보가 올바르지 않습니다.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason === "" || reason.length > 500) return bad("취소 사유(1~500자)가 필요합니다.");
  return call(deps, "notification_outbox_admin_cancel", { p_actor_id: input.actorId, p_id: input.id, p_reason: reason });
}

/** 실패 알림 다시 보내기(failed → pending). 사유 1~500자. 알림마다 3번까지(넘으면 DB가 CONFLICT, detail.retry_count·retry_max). */
export async function retryOutboxItem(
  deps: ParticipationDeps,
  input: { actorId: string; id: string; reason: string },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId) || !UUID.test(input.id)) return bad("처리 정보가 올바르지 않습니다.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason === "" || reason.length > 500) return bad("다시 보내는 사유(1~500자)가 필요합니다.");
  return call(deps, "notification_outbox_admin_retry", { p_actor_id: input.actorId, p_id: input.id, p_reason: reason });
}

/** 전송 확인 대기(보류) 알림 목록. DB notification_outbox_admin_resend_holds(service_role 전용, 승인 관리자 확인). */
export async function listResendHolds(deps: ParticipationDeps, input: { actorId: string }): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId)) return bad("처리 정보가 올바르지 않습니다.");
  return call(deps, "notification_outbox_admin_resend_holds", { p_actor_id: input.actorId });
}

/** 보류 처리 결정: delivered = 받은 것 확인(알림 닫음, 다시 보내지 않음), resend = 받지 못한 것 확인(새 세대로 보낼 차례). */
export const RESEND_HOLD_DECISIONS = ["delivered", "resend"] as const;
export type ResendHoldDecision = (typeof RESEND_HOLD_DECISIONS)[number];
/** resend일 때 DB가 요구하는 확인 문구(받는 사람이 받지 못한 것을 확인했다는 표시). */
export const NOT_DELIVERED_ACK = "NOT_DELIVERED_CHECKED";

/** 보류 알림 처리. 사유 1~500자, resend는 확인 문구가 정확히 NOT_DELIVERED_CHECKED일 때만(DB도 다시 검사). */
export async function resolveResendHold(
  deps: ParticipationDeps,
  input: { actorId: string; id: string; decision: string; reason: string; ack?: string | null },
): Promise<AdminOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId) || !UUID.test(input.id)) return bad("처리 정보가 올바르지 않습니다.");
  if (!(RESEND_HOLD_DECISIONS as readonly string[]).includes(input.decision)) return bad("처리 방법(받음 확인·다시 보내기)이 올바르지 않습니다.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason === "" || reason.length > 500) return bad("확인 내용(1~500자)이 필요합니다.");
  const ack = input.decision === "resend" ? (input.ack === NOT_DELIVERED_ACK ? NOT_DELIVERED_ACK : null) : null;
  if (input.decision === "resend" && ack === null) return bad("받는 분이 메일을 받지 못한 것을 확인했다고 표시해 주세요.");
  return call(deps, "notification_outbox_admin_resolve_hold", { p_actor_id: input.actorId, p_id: input.id, p_decision: input.decision, p_reason: reason, p_ack: ack });
}
