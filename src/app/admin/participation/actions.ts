"use server";
/**
 * 참여·입금·환불 관리자 서버 동작(FRONT-ADMIN-PARTICIPATION). Backend 함수(admin-service·outbox-service)만 부르는 얇은 배선이다.
 * - actorId는 양식 값이 아니라 getViewer()로 확인한 승인 관리자(로그인 + approved + admin)의 세션에서 꺼낸다. DB 함수도 다시 확인한다.
 * - 실거래 스위치(TRANSACTIONS_ENABLED)가 꺼져 있으면 Backend 함수가 DB를 부르지 않고 TRANSACTIONS_DISABLED를 돌려준다.
 * - 모든 동작은 useActionState용 (이전 상태, 양식 값) → 다음 상태. 성공하면 그 화면과 첫 화면(처리할 일 숫자)을 다시 그리고 ?notice=done으로 이동한다.
 * - 실패 안내에는 서버가 돌려준 쉬운 말만 쓰고 입력 원문은 담지 않는다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth/viewer";
import { transactionsEnabled } from "@/lib/env";
import {
  cancelOrder, closeShortfall, getRefundAccount, recordLatePayment, refundStep, rejectReport, reopenRefund, saveBankAccount, setCampaignAccount, setLiveSwitch,
  verifyPayment, type AdminOutcome,
} from "@/server/participations/admin-service";
import { cancelOutboxItem, resolveResendHold, retryOutboxItem } from "@/server/notifications/outbox-service";
import type { PpFormState, RefundAccountState } from "./_view/form-state";
import { kst, ORDER_VIEWS } from "./_view/labels";

const BASE = "/admin/participation";

async function actorId(): Promise<string | null> {
  const viewer = await getViewer();
  return viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin") ? viewer.userId : null;
}

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const intOf = (raw: string): number => (/^\d{1,12}$/.test(raw) ? Number(raw) : Number.NaN);
/** "44,000" "44 000" → 44000. 숫자 아닌 글자가 있으면 NaN(서버가 거절) */
const krwOf = (raw: string): number => intOf(raw.replace(/[,\s원]/g, ""));
const target = (fd: FormData) => ({ orderId: text(fd, "orderId"), expectedVersion: intOf(text(fd, "expectedVersion")) });

function failState(out: Extract<AdminOutcome, { ok: false }>, prev: PpFormState): PpFormState {
  const disabledNow = out.code === "TRANSACTIONS_DISABLED";
  return {
    seq: prev.seq + 1,
    tone: disabledNow ? "warning" : "error",
    message: disabledNow ? "지금은 처리할 수 없습니다. 실거래가 꺼져 있어 기록은 바뀌지 않았습니다." : out.message,
  };
}

async function finish(out: AdminOutcome, prev: PpFormState, path: string, query = ""): Promise<PpFormState> {
  if (out.ok) {
    revalidatePath(path);
    if (path !== BASE) revalidatePath(BASE);
    redirect(`${path}?${query}notice=done`);
  }
  return failState(out, prev);
}

const denied = (prev: PpFormState): PpFormState => ({ seq: prev.seq + 1, tone: "error", message: "승인된 관리자만 처리할 수 있습니다." });
const campaignPath = (fd: FormData) => {
  const id = text(fd, "campaignId");
  return /^[0-9a-f-]{36}$/i.test(id) ? `${BASE}/campaigns/${id}` : BASE;
};
/** 처리 뒤 돌아갈 때 보던 거르기를 지킨다(열쇠 목록 안 값만, 기본 todo는 생략). */
const viewQuery = (fd: FormData) => {
  const v = text(fd, "view");
  return v !== "todo" && ORDER_VIEWS.some((x) => x.key === v) ? `view=${v}&` : "";
};
const orderDone = (out: AdminOutcome, prev: PpFormState, fd: FormData) => finish(out, prev, campaignPath(fd), viewQuery(fd));

export async function verifyPaymentAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await verifyPayment({ actorId: actor, ...target(fd), receivedKrw: krwOf(text(fd, "receivedKrw")), reconciliationRef: text(fd, "reconciliationRef") });
  return orderDone(out, prev, fd);
}

export async function rejectReportAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  // R3: 사유는 운영 기록용, 회원용 문장(선택 300자)은 회원 내 참여 화면에 보인다
  const out = await rejectReport({ actorId: actor, ...target(fd), reason: text(fd, "reason"), memberMessage: text(fd, "memberMessage") });
  return orderDone(out, prev, fd);
}

export async function cancelOrderAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await cancelOrder({ actorId: actor, ...target(fd), reason: text(fd, "reason") });
  return orderDone(out, prev, fd);
}

export async function refundStepAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const step = text(fd, "step");
  if (step !== "start" && step !== "complete" && step !== "reject") return { seq: prev.seq + 1, tone: "error", message: "환불 단계가 올바르지 않습니다." };
  const out = await refundStep({ actorId: actor, ...target(fd), step, payoutRef: text(fd, "payoutRef"), note: text(fd, "note") });
  return orderDone(out, prev, fd);
}

export async function closeShortfallAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await closeShortfall({ actorId: actor, campaignId: text(fd, "campaignId"), reason: text(fd, "reason") });
  return orderDone(out, prev, fd);
}

/** R5: 반려된 환불을 새로 접수(사유 1~1000자) */
export async function reopenRefundAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await reopenRefund({ actorId: actor, ...target(fd), reason: text(fd, "reason") });
  return orderDone(out, prev, fd);
}

/** R5: 환불 뒤 늦게 온 돈 기록(1원 이상, 같은 금액 환불 접수가 함께 생김) */
export async function recordLatePaymentAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await recordLatePayment({ actorId: actor, ...target(fd), receivedKrw: krwOf(text(fd, "receivedKrw")), reason: text(fd, "reason"), reconciliationRef: text(fd, "reconciliationRef") });
  return orderDone(out, prev, fd);
}

export async function cancelOutboxItemAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await cancelOutboxItem({ actorId: actor, id: text(fd, "id"), reason: text(fd, "reason") });
  return finish(out, prev, `${BASE}/outbox`);
}

/** 실패 알림을 보낼 차례로 되돌림(사유 1~500자, 3번까지). 실제 발송은 아직 없음. */
export async function retryOutboxItemAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await retryOutboxItem({ actorId: actor, id: text(fd, "id"), reason: text(fd, "reason") });
  return finish(out, prev, `${BASE}/outbox`, "status=failed&");
}

/** 전송 확인 대기(보류) 처리: decision = delivered(받음 확인 → 닫기) | resend(받지 못함 확인 → 새로 보낼 차례, 확인 표시 필수). 일반 다시 보내기와 다른 경로. */
export async function resolveResendHoldAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await resolveResendHold({ actorId: actor, id: text(fd, "id"), decision: text(fd, "decision"), reason: text(fd, "reason"), ack: text(fd, "ack") || null });
  return finish(out, prev, `${BASE}/outbox`, "status=hold&");
}

/**
 * ADMIN-R3: 환불 계좌 보기. 이동하지 않고 상태로만 돌려준다(계좌를 주소·캐시에 남기지 않음). 볼 때마다 DB가 감사 기록.
 * 실패 안내는 서버 문장만, 계좌 원문은 성공 상태의 account에만.
 */
export async function viewRefundAccountAction(prev: RefundAccountState, fd: FormData): Promise<RefundAccountState> {
  const next = { seq: prev.seq + 1, account: null, submittedAt: null };
  const actor = await actorId();
  if (!actor) return { ...next, tone: "error", message: "승인된 관리자만 볼 수 있습니다." };
  const out = await getRefundAccount({ actorId: actor, orderId: text(fd, "orderId") });
  if (!out.ok) {
    const disabledNow = out.code === "TRANSACTIONS_DISABLED";
    return { ...next, tone: disabledNow ? "warning" : "error", message: disabledNow ? "지금은 볼 수 없습니다. 실거래가 꺼져 있습니다." : out.message };
  }
  const d = out.detail ?? {};
  const a = d.account as { bank_name?: unknown; account_number?: unknown; holder_name?: unknown } | undefined;
  if (d.submitted !== true || !a || typeof a.bank_name !== "string" || typeof a.account_number !== "string" || typeof a.holder_name !== "string") {
    return { ...next, tone: "warning", message: "회원이 아직 환불 계좌를 적지 않았습니다." };
  }
  return {
    seq: next.seq, tone: null, message: null,
    account: { bankName: a.bank_name, accountNumber: a.account_number, holderName: a.holder_name },
    submittedAt: kst(typeof d.submitted_at === "string" ? d.submitted_at : null),
  };
}

const SETTINGS = `${BASE}/settings`;
const checked = (fd: FormData, k: string) => fd.get(k) === "on";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ADMIN-R3: 즉시 끄기 DB 스위치. 켜기는 주인님 승인 확인 칸이 있어야 보낸다(끄기는 언제나 바로). */
export async function setLiveSwitchAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const want = text(fd, "enabled");
  if (want !== "on" && want !== "off") return { seq: prev.seq + 1, tone: "error", message: "켜기·끄기 값이 올바르지 않습니다." };
  if (want === "on" && !transactionsEnabled()) return { seq: prev.seq + 1, tone: "error", message: "배포 설정이 꺼져 있어 켤 수 없습니다." };
  if (want === "on" && !checked(fd, "ownerApproved")) return { seq: prev.seq + 1, tone: "error", message: "주인님 승인을 받았는지 확인해 주세요." };
  const out = await setLiveSwitch({ actorId: actor, enabled: want === "on", reason: text(fd, "reason") });
  if (out.ok) revalidatePath(`${BASE}/campaigns`, "layout");
  return finish(out, prev, SETTINGS);
}

/** ADMIN-R3: 입금 계좌 만들기(id 없음)·고치기. 계좌번호 빈칸은 서버가 뺀다. */
export async function saveBankAccountAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const id = text(fd, "accountId");
  const out = await saveBankAccount({
    actorId: actor, id: id === "" ? null : id,
    bankName: text(fd, "bankName"), accountNumber: text(fd, "accountNumber"), holderName: text(fd, "holderName"),
    isDefault: checked(fd, "isDefault"), active: checked(fd, "active"), reason: text(fd, "reason"),
  });
  return finish(out, prev, SETTINGS);
}

/** ADMIN-R3: 캠페인 입금 계좌. 비우면 사이트 기본 계좌. */
export async function setCampaignAccountAction(prev: PpFormState, fd: FormData): Promise<PpFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const raw = text(fd, "accountId");
  if (raw !== "" && !UUID_RE.test(raw)) return { seq: prev.seq + 1, tone: "error", message: "계좌 선택이 올바르지 않습니다." };
  const out = await setCampaignAccount({ actorId: actor, campaignId: text(fd, "campaignId"), accountId: raw === "" ? null : raw, reason: text(fd, "reason") });
  return orderDone(out, prev, fd);
}
