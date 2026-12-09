/**
 * F04 관리자 입금·환불 서버 배선(server-only). 실거래 스위치(환경 변수 TRANSACTIONS_ENABLED=on, 기본 꺼짐)가 꺼져 있는 동안
 * 모든 함수가 TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다(R2 설정 함수 다섯 개는 예외: 스위치·계좌는 꺼진 채로 관리).
 * actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자(admin + approved)여야 한다. DB 함수도 다시 확인한다.
 */
import "server-only";
import {
  cancelOrder as cancelCore,
  closeShortfall as shortfallCore,
  getLiveSwitch as getSwitchCore,
  listBankAccounts as listAccountsCore,
  listCampaigns as campaignsCore,
  listOrders as listCore,
  recordLatePayment as lateCore,
  refundStep as refundCore,
  reopenRefund as reopenCore,
  saveBankAccount as saveAccountCore,
  rejectReport as rejectCore,
  searchOrders as searchCore,
  setCampaignAccount as campaignAccountCore,
  setLiveSwitch as setSwitchCore,
  verifyPayment as verifyCore,
  type AdminOutcome,
} from "./admin-core";
import { getRefundAccount as getRefundCore, type RefundAccountOutcome } from "./refund-account-core";
import { participationDeps as deps, refundAccountDeps } from "./service";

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

// R2 관리자 설정(실거래가 꺼져 있어도 동작): 즉시 끄기 DB 스위치·입금 계좌
export const getLiveSwitch = (input: Args<typeof getSwitchCore>): Promise<AdminOutcome> => getSwitchCore(deps, input);
export const setLiveSwitch = (input: Args<typeof setSwitchCore>): Promise<AdminOutcome> => setSwitchCore(deps, input);
export const listBankAccounts = (input: Args<typeof listAccountsCore>): Promise<AdminOutcome> => listAccountsCore(deps, input);
export const saveBankAccount = (input: Args<typeof saveAccountCore>): Promise<AdminOutcome> => saveAccountCore(deps, input);
export const setCampaignAccount = (input: Args<typeof campaignAccountCore>): Promise<AdminOutcome> => campaignAccountCore(deps, input);

// R3 회원 환불 계좌 보기(관리자만, 볼 때마다 감사). detail.account = { bank_name, account_number, holder_name }
export const getRefundAccount = (input: { actorId: string; orderId: string }): Promise<RefundAccountOutcome> => getRefundCore(refundAccountDeps, input);

export type { AdminOutcome, OrderFilter, RefundStep } from "./admin-core";
export type { RefundAccountOutcome } from "./refund-account-core";
export { ORDER_FILTERS } from "./admin-core";
