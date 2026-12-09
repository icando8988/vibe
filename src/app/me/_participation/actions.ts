"use server";
/**
 * 회원 참여 서버 동작(FRONT-MEMBER-PARTICIPATION). Backend 회원 함수(service.ts)만 부르는 얇은 배선이다.
 * - 회원 번호는 양식 값이 아니라 getViewer()로 확인한 승인 회원(decideAccess approved_member)의 세션에서 꺼낸다. DB 함수도 다시 확인한다.
 * - Next 서버 동작은 같은 사이트 요청만 받는다(출처 검사). 실거래가 꺼져 있으면 Backend 함수가 DB를 부르지 않고 TRANSACTIONS_DISABLED.
 * - 성공하면 내 참여와 그 신청의 입금 안내를 다시 그리고, 보던 화면(양식 숨은 칸 back: 정해 둔 두 경로만)으로 ?notice=done.
 * - 실패 안내는 서버가 돌려준 쉬운 말만. 입력 원문(계좌 등)은 담지 않는다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { decideAccess, getViewer } from "@/lib/auth/viewer";
import { applyParticipation, cancelParticipation, reportPayment, submitRefundAccount } from "@/server/participations/service";
import type { MpFormState } from "./form-state";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function memberId(): Promise<string | null> {
  const viewer = await getViewer();
  return decideAccess(viewer, "approved_member").allowed && viewer.kind === "member" ? viewer.userId : null;
}

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const intOf = (raw: string): number => (/^\d{1,12}$/.test(raw) ? Number(raw) : Number.NaN);
const target = (fd: FormData) => ({ orderId: text(fd, "orderId"), expectedVersion: intOf(text(fd, "expectedVersion")) });

/** 돌아갈 화면: 입금 안내(그 신청)면 그곳, 아니면 내 참여 */
function backOf(fd: FormData): string {
  const id = text(fd, "orderId");
  return text(fd, "back") === "guide" && UUID.test(id) ? `/me/participations/${id}` : "/me";
}

type Out = { ok: true } | { ok: false; code: string; message: string };

function failState(out: Extract<Out, { ok: false }>, prev: MpFormState): MpFormState {
  const off = out.code === "TRANSACTIONS_DISABLED";
  return {
    seq: prev.seq + 1,
    tone: off ? "warning" : "error",
    message: off ? "지금은 처리할 수 없습니다. 실거래가 꺼져 있어 기록은 바뀌지 않았습니다." : out.message,
  };
}

function finish(out: Out, prev: MpFormState, fd: FormData): MpFormState {
  if (out.ok) {
    const id = text(fd, "orderId");
    revalidatePath("/me");
    if (UUID.test(id)) revalidatePath(`/me/participations/${id}`);
    redirect(`${backOf(fd)}?notice=done`);
  }
  return failState(out, prev);
}

const denied = (prev: MpFormState): MpFormState => ({ seq: prev.seq + 1, tone: "error", message: "로그인한 승인 회원만 처리할 수 있습니다." });

/** 입금했다고 알리기(관리자 확인 요청). 메모 200자, 계좌번호는 적지 않게 안내. */
export async function reportPaymentAction(prev: MpFormState, fd: FormData): Promise<MpFormState> {
  const userId = await memberId();
  if (!userId) return denied(prev);
  return finish(await reportPayment({ userId, ...target(fd), memberNote: text(fd, "memberNote") }), prev, fd);
}

/** 신청 취소(입금 전이면 바로 취소, 그 밖은 취소 요청). 사유 500자. */
export async function cancelParticipationAction(prev: MpFormState, fd: FormData): Promise<MpFormState> {
  const userId = await memberId();
  if (!userId) return denied(prev);
  return finish(await cancelParticipation({ userId, ...target(fd), reason: text(fd, "reason") }), prev, fd);
}

/** 환불 받을 계좌 적기(서버가 암호화해 보관, 회원 화면에 다시 보이지 않음). */
export async function refundAccountAction(prev: MpFormState, fd: FormData): Promise<MpFormState> {
  const userId = await memberId();
  if (!userId) return denied(prev);
  const out = await submitRefundAccount({
    userId,
    orderId: text(fd, "orderId"),
    bankName: text(fd, "bankName"),
    accountNumber: text(fd, "accountNumber"),
    holderName: text(fd, "holderName"),
  });
  return finish(out, prev, fd);
}

/**
 * 책 화면 참여 신청. 정책 버전·요청 번호(idempotency key)는 화면이 그린 숨은 칸 그대로(서버가 형식 검사).
 * 성공(같은 요청 다시 보냄 포함)하면 그 신청의 입금 안내로 ?notice=applied. 실패는 서버 문장 그대로(매진·1인 최대 등).
 */
export async function applyParticipationAction(prev: MpFormState, fd: FormData): Promise<MpFormState> {
  const userId = await memberId();
  if (!userId) return denied(prev);
  const out = await applyParticipation({
    userId,
    campaignId: text(fd, "campaignId"),
    quantity: intOf(text(fd, "quantity")),
    idempotencyKey: text(fd, "idempotencyKey"),
    policyVersion: text(fd, "policyVersion"),
  });
  if (!out.ok) return failState(out, prev);
  const slug = text(fd, "slug");
  revalidatePath("/me");
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug.length <= 100) revalidatePath(`/books/${slug}`);
  redirect(`/me/participations/${out.order.id}?notice=applied`);
}
