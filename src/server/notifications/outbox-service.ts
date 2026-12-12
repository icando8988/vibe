/**
 * F05 운영 알림 대기열 서버 배선(server-only). 실거래 스위치(환경 변수 TRANSACTIONS_ENABLED=on, 기본 꺼짐)가 꺼져 있는 동안
 * TRANSACTIONS_DISABLED만 돌려주고 DB 연결을 만들지 않는다. actorId는 getViewer로 확인한 승인 관리자여야 한다.
 */
import "server-only";
import { participationDeps as deps } from "@/server/participations/service";
import {
  cancelOutboxItem as cancelCore, listOutbox as listCore, listResendHolds as holdsCore, resolveResendHold as resolveCore, retryOutboxItem as retryCore,
} from "./outbox-core";
import type { AdminOutcome } from "@/server/participations/admin-core";

type Args<F> = F extends (d: never, input: infer I) => unknown ? I : never;

export const listOutbox = (input: Args<typeof listCore>): Promise<AdminOutcome> => listCore(deps, input);
export const cancelOutboxItem = (input: Args<typeof cancelCore>): Promise<AdminOutcome> => cancelCore(deps, input);
export const retryOutboxItem = (input: Args<typeof retryCore>): Promise<AdminOutcome> => retryCore(deps, input);
export const listResendHolds = (input: Args<typeof holdsCore>): Promise<AdminOutcome> => holdsCore(deps, input);
export const resolveResendHold = (input: Args<typeof resolveCore>): Promise<AdminOutcome> => resolveCore(deps, input);
