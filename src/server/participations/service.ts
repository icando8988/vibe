/**
 * F03 참여·취소 서버 배선(server-only). 실거래 스위치(환경 변수 TRANSACTIONS_ENABLED=on, 기본 꺼짐)가 꺼져 있는 동안
 * 모든 함수가 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다. 스위치는 부를 때마다 읽는다.
 * 환경 변수가 켜져 있어도 DB 즉시 끄기 스위치(participation_live_enabled)가 꺼져 있으면 DB 함수를 부르지 않는다(R2).
 * userId는 부르는 쪽이 getViewer로 확인한 세션 사용자여야 한다.
 */
import "server-only";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { submitRefundAccount as submitRefundCore, type RefundAccountDeps, type RefundAccountOutcome } from "./refund-account-core";
import { transactionsEnabled } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import {
  applyParticipation as applyCore,
  cancelParticipation as cancelCore,
  listMyParticipations as listMineCore,
  reportPayment as reportCore,
  type ApplyInput,
  type CancelInput,
  type MemberOrdersOutcome,
  type ParticipationDeps,
  type ParticipationOutcome,
  type ReportPaymentInput,
  type RpcLike,
} from "./core";

export const participationDeps: ParticipationDeps = {
  // 관리자(admin-service)·알림(outbox-service)도 이 객체를 쓴다. getter라 요청마다 환경 변수를 다시 읽는다.
  get enabled() {
    return transactionsEnabled();
  },
  getClient: () => createSupabaseServiceClient() as unknown as RpcLike | null,
  // R2 즉시 끄기 DB 스위치: 켜짐 = 환경 변수 on 그리고 DB 스위치 on. 결과가 정확히 true일 때만 켜짐.
  liveCheck: async (client) => {
    const { data, error } = await client.rpc("participation_live_enabled", {});
    if (error) throw new Error("live check failed");
    return data === true;
  },
};

export function applyParticipation(input: ApplyInput): Promise<ParticipationOutcome> {
  return applyCore(participationDeps, input);
}

export function cancelParticipation(input: CancelInput): Promise<ParticipationOutcome> {
  return cancelCore(participationDeps, input);
}

/** 회원 "입금했어요"(관리자 확인 요청). */
export function reportPayment(input: ReportPaymentInput): Promise<ParticipationOutcome> {
  return reportCore(participationDeps, input);
}

/** 회원 본인 신청 목록·한 건. userId는 getViewer로 확인한 세션 사용자. */
export function listMyParticipations(input: { userId: string; orderId?: string | null }): Promise<MemberOrdersOutcome> {
  return listMineCore(participationDeps, input);
}

// R3 회원 환불 계좌: 같은 스위치·연결 + 키링(DISTRIBUTION_TOKEN_KEY, 기존 키 저장소와 같은 키). getter를 펼치지 않고 그대로 넘긴다.
export const refundAccountDeps: RefundAccountDeps = {
  get enabled() {
    return participationDeps.enabled;
  },
  getClient: () => participationDeps.getClient(),
  liveCheck: (client) => participationDeps.liveCheck!(client),
  loadKeyring: () => loadKeyring(process.env),
};

export function submitRefundAccount(input: Parameters<typeof submitRefundCore>[1]): Promise<RefundAccountOutcome> {
  return submitRefundCore(refundAccountDeps, input);
}

export type { ApplyInput, CancelInput, MemberOrdersOutcome, ParticipationOrder, ParticipationOutcome, ReportPaymentInput } from "./core";
