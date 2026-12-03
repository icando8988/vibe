/**
 * 쓰레드 자동화 T2 '지금 발행' 런타임 배선(server-only). 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 6절.
 * 실행기 조립은 게시 기반 threads-runtime.ts의 buildThreadsWorkerDeps를 그대로 쓰고, 시간 한도는 실행 진입점과 같은 THREADS_RUNNER_LIMITS.
 * 실행기 조립(서비스 키·키링·fetch)은 게시 준비 판정과 작업 생성이 끝난 뒤에만 일어난다.
 */
import "server-only";
import { requireDistributionActor } from "../../actor";
import { getServiceRpcClient } from "../../blog/service";
import { loadKeyring } from "../../connections/crypto";
import { listJobs } from "../../jobs-read";
import { THREADS_RUNNER_ENV, THREADS_RUNNER_LIMITS } from "../../live/threads-runner";
import { buildThreadsWorkerDeps } from "../../live/threads-runtime";
import { runThreadsLiveOnce } from "../../live/threads-worker";
import { getContentDetail } from "../../read";
import { getSessionReadSource } from "../../read-session";
import { getLiveControls } from "../../runtime-controls";
import {
  getThreadsPublishState as stateCore,
  publishThreadsNow as publishCore,
  type PublishDeps,
  type PublishNotice,
  type ThreadsPublishState,
} from "./publish-core";

const appSwitchOn = () => process.env[THREADS_RUNNER_ENV.enabled] === "1";

function deps(): PublishDeps {
  return {
    resolveActor: requireDistributionActor,
    getClient: getServiceRpcClient,
    appSwitchOn,
    storageReady: () => loadKeyring(process.env).status === "ok" && getServiceRpcClient() !== null,
    readControls: () => getLiveControls({ resolveActor: requireDistributionActor, getClient: getServiceRpcClient }),
    readContent: async (contentId) => getContentDetail(await getSessionReadSource(), contentId),
    listJobs: async (contentId) => listJobs(await getSessionReadSource(), { contentId }),
    runWorker: () =>
      runThreadsLiveOnce({
        ...buildThreadsWorkerDeps(),
        liveEnabled: appSwitchOn(),
        leaseSeconds: THREADS_RUNNER_LIMITS.leaseSeconds,
        pollIntervalMs: THREADS_RUNNER_LIMITS.pollIntervalMs,
        maxPolls: THREADS_RUNNER_LIMITS.maxPolls,
      }),
  };
}

export function publishThreadsNow(form: { get(name: string): unknown }): Promise<{ notice: PublishNotice; jobId: string | null }> {
  return publishCore(deps(), form);
}

export function getThreadsPublishState(contentId?: string): Promise<ThreadsPublishState> {
  return stateCore(deps(), contentId);
}

export type { LatestLiveJob, PublishBlock, PublishNotice, PublishOff, ThreadsPublishState } from "./publish-core";
export { PUBLISH_NOTICES } from "./publish-core";
