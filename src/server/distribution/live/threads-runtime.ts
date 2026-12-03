/**
 * Threads 텍스트 live 실행기 런타임 연결(server-only) — RUN-THREADS-LIVE-ENTRYPOINT-R1(2026-11-28).
 * threads-runner.ts가 활성·인증·요청 형태 검사를 통과한 뒤에만 buildThreadsWorkerDeps()를 1회 부른다(그 전에는 이 모듈의 어떤 생성도 없다).
 *
 * 조립:
 *   getClient  = lib/supabase/admin.ts createSupabaseServiceClient()의 service RPC client(세션 actor는 쓰지 않는다, Storage 없음)
 *   getKeyring = loadKeyring(process.env)  (env 이름 DISTRIBUTION_TOKEN_KEY — 값은 이 파일이 다루지 않는다)
 *   http       = { fetch: globalThis.fetch, timeoutMs: THREADS_RUNNER_LIMITS.providerTimeoutMs }
 *                (임의 URL 없음 — 주소는 threads/client.ts가 graph.threads.net으로 정한다)
 *   workerId   = threads-live-run-<16 hex>  (호출마다 새 값, distribution_assert_worker_ref 범위)
 * Instagram 런타임·자격 증명·env를 쓰지 않는다. 이 파일은 로그를 쓰지 않고, 값(토큰·키·URL)을 결과에 싣지 않는다.
 */
import "server-only";
import { randomBytes } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { loadKeyring, type KeyringResult } from "../connections/crypto";
import type { ThreadsHttpDeps } from "../threads/types";
import type { RpcClient } from "../write-runner";
import { THREADS_RUNNER_LIMITS, THREADS_RUNNER_WORKER_PREFIX, type ThreadsRunnerWorkerDeps } from "./threads-runner";

export type ThreadsRuntimeSources = {
  getClient: () => RpcClient | null;
  getKeyring: () => KeyringResult;
  fetch: ThreadsHttpDeps["fetch"];
  randomHex?: () => string;
};

/** 순수 조립(시험 대상). */
export function composeThreadsWorkerDeps(src: ThreadsRuntimeSources): ThreadsRunnerWorkerDeps {
  const id = `${THREADS_RUNNER_WORKER_PREFIX}${(src.randomHex ?? (() => randomBytes(8).toString("hex")))()}`;
  return {
    getClient: src.getClient,
    getKeyring: src.getKeyring,
    http: { fetch: src.fetch, timeoutMs: THREADS_RUNNER_LIMITS.providerTimeoutMs },
    workerId: () => id,
  };
}

export function buildThreadsWorkerDeps(): ThreadsRunnerWorkerDeps {
  const sb = createSupabaseServiceClient();
  const client: RpcClient | null = sb ? { rpc: (fn, params) => sb.rpc(fn, params) as unknown as PromiseLike<{ data: unknown; error: unknown }> } : null;
  return composeThreadsWorkerDeps({
    getClient: () => client,
    getKeyring: () => loadKeyring(process.env),
    fetch: (input, init) => globalThis.fetch(input, init),
  });
}
