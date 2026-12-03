/**
 * 게시 스위치 화면용 상태 런타임 배선(server-only, 읽기 전용). 계약: BE-PUBLISH-SWITCH-BOARD-CONTRACT-20261204-CC-BACKEND-01.md.
 * 스위치 판정 조건은 T2 '지금 발행'(automation/threads/publish-service.ts)과 같다.
 */
import "server-only";
import { requireDistributionActor } from "./actor";
import { getServiceRpcClient } from "./blog/service";
import { loadKeyring } from "./connections/crypto";
import { THREADS_RUNNER_ENV } from "./live/threads-runner";
import { rows, run } from "./read";
import { getSessionReadSource } from "./read-session";
import { getPublishSwitchBoard as boardCore, type PublishSwitchBoard } from "./runtime-controls-board-core";
import { readLiveControls } from "./runtime-controls-view";

export async function getPublishSwitchBoard(): Promise<PublishSwitchBoard> {
  return boardCore({
    resolveActor: requireDistributionActor,
    readControls: readLiveControls,
    threadsAppSwitchOn: () => process.env[THREADS_RUNNER_ENV.enabled] === "1",
    storageReady: () => loadKeyring(process.env).status === "ok" && getServiceRpcClient() !== null,
    readHeldIds: async (channel, limit) =>
      run(await getSessionReadSource(), async (s) =>
        (
          await rows(s, {
            table: "distribution_jobs",
            columns: ["id"],
            filters: [
              { col: "channel", op: "eq", value: channel },
              { col: "status", op: "eq", value: "scheduled" },
              { col: "hold_reason", op: "eq", value: "live_gate_closed" },
            ],
            limit,
          })
        )
          .map((r) => r.id)
          .filter((id): id is string => typeof id === "string"),
      ),
  });
}

export type { HeldCount, PublishSwitchBoard, ScopeRow, ThreadsOff } from "./runtime-controls-board-core";
