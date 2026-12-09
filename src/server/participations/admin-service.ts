/**
 * F04 관리자 입금·환불 서버 배선(server-only). 실거래 스위치(TRANSACTIONS_ENABLED, 코드 상수 false)가 꺼져 있는 동안
 * 모든 함수가 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다.
 * actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자(admin + approved)여야 한다. DB 함수도 다시 확인한다.
 */
import "server-only";
import {
  cancelOrder as cancelCore,
  closeShortfall as shortfallCore,
  listCampaigns as campaignsCore,
  listOrders as listCore,
  recordLatePayment as lateCore,
  refundStep as refundCore,
  reopenRefund as reopenCore,
  rejectReport as rejectCore,
  searchOrders as searchCore,
  verifyPayment as verifyCore,
  type AdminOutcome,
} from "./admin-core";
import { participationDeps as deps } from "./service";

type Args<F> = F extends (d: never, input: infer I) => unknown ? I : never;

export const verifyPayment = (input: Args<typeof verifyCore>): Promise<AdminOutcome> => verifyCore(deps, input);
export const rejectReport = (input: Args<typeof rejectCore>): Promise<AdminOutcome> => rejectCore(deps, input);
export const cancelOrder = (input: Args<typeof cancelCore>): Promise<AdminOutcome> => cancelCore(deps, input);
export const refundStep = (input: Args<typeof refundCore>): Promise<AdminOutcome> => refundCore(deps, input);
export const reopenRefund = (input: Args<typeof reopenCore>): Promise<AdminOutcome> => reopenCore(deps, input);
export const recordLatePayment = (input: Args<typeof lateCore>): Promise<AdminOutcome> => lateCore(deps, input);
export const closeShortfall = (input: Args<typeof shortfallCore>): Promise<AdminOutcome> => shortfallCore(deps, input);
export const listOrders = (input: Args<typeof listCore>): Promise<AdminOutcome> => listCore(deps, input);
export const listCampaigns = (input: Args<typeof campaignsCore>): Promise<AdminOutcome> => campaignsCore(deps, input);
export const searchOrders = (input: Args<typeof searchCore>): Promise<AdminOutcome> => searchCore(deps, input);

export type { AdminOutcome, OrderFilter, RefundStep } from "./admin-core";
export { ORDER_FILTERS } from "./admin-core";
