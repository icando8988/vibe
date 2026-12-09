/**
 * F03 참여·취소 서버 배선(server-only). 실거래 스위치(TRANSACTIONS_ENABLED, 코드 상수 false)가 꺼져 있는 동안
 * 두 함수 모두 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다.
 * userId는 부르는 쪽이 getViewer로 확인한 세션 사용자여야 한다.
 */
import "server-only";
import { TRANSACTIONS_ENABLED } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import {
  applyParticipation as applyCore,
  cancelParticipation as cancelCore,
  reportPayment as reportCore,
  type ApplyInput,
  type CancelInput,
  type ParticipationDeps,
  type ParticipationOutcome,
  type ReportPaymentInput,
  type RpcLike,
} from "./core";

export const participationDeps: ParticipationDeps = {
  enabled: TRANSACTIONS_ENABLED,
  getClient: () => createSupabaseServiceClient() as unknown as RpcLike | null,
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

export type { ApplyInput, CancelInput, ParticipationOrder, ParticipationOutcome, ReportPaymentInput } from "./core";
