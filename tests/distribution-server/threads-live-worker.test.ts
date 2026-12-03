/**
 * LIVE-WORKER-029 — Threads 텍스트 live 워커(모의 RPC + 모의 fetch).
 * 실제 Threads/Meta·Supabase 호출 없음, 실제 토큰 없음(실행마다 만든 임시 값). globalThis.fetch 호출 0회 확인.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { encryptCredential, parseKeyring, SecretToken, type Keyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { LIVE_WORKER_RPC, PERMALINK_UNCONFIRMED_ISSUE, runThreadsLiveOnce, type ThreadsLiveWorkerDeps } from "@/server/distribution/live/threads-worker";
import type { ThreadsHttpDeps } from "@/server/distribution/threads/types";
import type { RpcClient, RpcResponse } from "@/server/distribution/write-runner";

const TOKEN = `THlive_${randomBytes(16).toString("hex")}`;
const KEY = `v1:${randomBytes(32).toString("base64")}`;
const keyringResult = parseKeyring(KEY) as Extract<KeyringResult, { status: "ok" }>;
const keyring: Keyring = keyringResult.keyring;
const JOB = "00000000-0000-4000-8000-0000000000a1";
const ATT = "00000000-0000-4000-8000-0000000000b1";
const CONN = "00000000-0000-4000-8000-0000000000c9";
const OWNER = "00000000-0000-4000-8000-00000000000a";
const ACC = "17841400000000001";
const CONTAINER = "18000000000000001";
const POST = "18100000000000001";
const PERMALINK = "https://www.threads.net/@vibe/post/ABC123";
const globalFetch = vi.spyOn(globalThis, "fetch");
afterAll(() => expect(globalFetch).not.toHaveBeenCalled());

type Ev = { kind: "rpc"; fn: string; params: Record<string, unknown> } | { kind: "http"; op: string };
type Handler = (params: Record<string, unknown>) => RpcResponse | "throw";

function envelopeRow() {
  const env = encryptCredential(keyring, { ownerId: OWNER, channel: "threads", providerAccountId: ACC }, new SecretToken(TOKEN));
  return {
    connection_id: CONN,
    owner_id: OWNER,
    channel: "threads",
    provider_account_id: ACC,
    key_version: env.keyVersion,
    aad_version: 1,
    ciphertext: env.ciphertext,
    nonce: env.nonce,
    auth_tag: env.tag,
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    row_version: 1,
  };
}

const okCtx = (over: Record<string, unknown> = {}) => ({
  ok: true,
  body: "안녕하세요 Threads 텍스트",
  connection_id: CONN,
  owner_id: OWNER,
  external_account_id: ACC,
  attempt_no: 1,
  phase_reached: "none",
  provider_container_id: null,
  container_status: null,
  ...over,
});

/** 기본 RPC 동작(행복 경로). 단계 진행을 기억해 두 번째 context가 ready·컨테이너를 돌려준다. */
function scenario(over: Partial<Record<string, Handler>> = {}, ctxOver: Array<Record<string, unknown>> = []) {
  const events: Ev[] = [];
  let phase = "none";
  let container: string | null = null;
  let ctxCalls = 0;
  const base: Record<string, Handler> = {
    [LIVE_WORKER_RPC.claim]: () => ({ data: { claimed: true, job_id: JOB, attempt_id: ATT, attempt_no: 1, resumed: false }, error: null }),
    [LIVE_WORKER_RPC.context]: () => {
      const o = ctxOver[ctxCalls++] ?? {};
      return { data: okCtx({ phase_reached: phase, provider_container_id: container, container_status: phase === "ready" ? "FINISHED" : null, ...o }), error: null };
    },
    distribution_read_channel_credential: () => ({ data: [envelopeRow()], error: null }),
    [LIVE_WORKER_RPC.advance]: (p) => {
      phase = p.p_to_phase as string;
      if (p.p_provider_container_id) container = p.p_provider_container_id as string;
      return { data: 5, error: null };
    },
    [LIVE_WORKER_RPC.complete]: (p) => ({ data: p.p_outcome === "dry_run_ok" ? "dry_run_succeeded" : p.p_outcome, error: null }),
    [LIVE_WORKER_RPC.lateEvidence]: () => ({ data: "00000000-0000-4000-8000-0000000000e1", error: null }),
    [LIVE_WORKER_RPC.requestPublish]: () => {
      phase = "publish_requested";
      return { data: { authorized: true, job_version: 9 }, error: null };
    },
  };
  const handlers = { ...base, ...over };
  const client: RpcClient = {
    async rpc(fn, params) {
      events.push({ kind: "rpc", fn, params });
      const h = handlers[fn];
      if (!h) throw new Error(`unexpected rpc ${fn}`);
      const r = h(params);
      if (r === "throw") throw new Error("connection lost");
      return r;
    },
  };
  return { events, client };
}

type HttpReply = { status: number; body?: unknown } | "hang";
function http(events: Ev[], replies: Partial<Record<"create" | "status" | "publish" | "permalink", HttpReply[]>> = {}): ThreadsHttpDeps {
  const defaults: Record<string, HttpReply[]> = {
    create: [{ status: 200, body: { id: CONTAINER } }],
    status: [{ status: 200, body: { status: "FINISHED" } }],
    publish: [{ status: 200, body: { id: POST } }],
    permalink: [{ status: 200, body: { permalink: PERMALINK } }],
  };
  const idx: Record<string, number> = {};
  return {
    timeoutMs: 30,
    fetch: async (url: string, init: RequestInit) => {
      const op = url.includes("/threads_publish") ? "publish" : url.endsWith("/threads") ? "create" : url.includes("fields=permalink") ? "permalink" : "status";
      events.push({ kind: "http", op });
      const list = (replies as Record<string, HttpReply[] | undefined>)[op] ?? defaults[op] ?? [];
      const i = (idx[op] = (idx[op] ?? -1) + 1);
      const r = list[Math.min(i, list.length - 1)];
      if (!r) throw new Error("no reply");
      if (r === "hang") {
        return new Promise<Response>((_res, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
      }
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    },
  };
}

function deps(client: RpcClient, h: ThreadsHttpDeps | null, over: Partial<ThreadsLiveWorkerDeps> = {}): ThreadsLiveWorkerDeps {
  return {
    liveEnabled: true,
    getClient: () => client,
    getKeyring: () => keyringResult,
    http: h,
    workerId: () => "threads-live-test",
    sleep: async () => undefined,
    maxPolls: 3,
    ...over,
  };
}

const seq = (events: Ev[]) =>
  events
    .filter((e) => !(e.kind === "rpc" && e.fn === "distribution_read_channel_credential"))
    .map((e) => (e.kind === "http" ? `http:${e.op}` : e.fn === LIVE_WORKER_RPC.advance ? `advance:${e.params.p_to_phase}` : e.fn === LIVE_WORKER_RPC.complete ? `complete:${e.params.p_outcome}` : e.fn));
const httpCount = (events: Ev[], op: string) => events.filter((e) => e.kind === "http" && e.op === op).length;
const completes = (events: Ev[]) => events.filter((e): e is Extract<Ev, { kind: "rpc" }> => e.kind === "rpc" && e.fn === LIVE_WORKER_RPC.complete);
const noToken = (...xs: unknown[]) => xs.forEach((x) => expect(JSON.stringify(x)).not.toContain(TOKEN));

describe("기본 닫힘(fail closed)", () => {
  it("liveEnabled가 true가 아니면 RPC·HTTP 0회", async () => {
    const s = scenario();
    const h = http(s.events);
    for (const v of [false, undefined, "true", 1] as unknown[]) {
      expect(await runThreadsLiveOnce(deps(s.client, h, { liveEnabled: v as boolean }))).toEqual({ status: "disabled" });
    }
    expect(s.events).toHaveLength(0);
  });
  it("HTTP·키링·service 연결이 없으면 not_ready, RPC 0회", async () => {
    const s = scenario();
    expect(await runThreadsLiveOnce(deps(s.client, null))).toEqual({ status: "not_ready" });
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events), { getKeyring: () => ({ status: "not_configured" }) }))).toEqual({ status: "not_ready" });
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events), { getClient: () => null }))).toEqual({ status: "not_ready" });
    expect(s.events).toHaveLength(0);
  });
  it("선점 대상 없음 → idle, 외부 호출 0", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.claim]: () => ({ data: { claimed: false }, error: null }) });
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toEqual({ status: "idle" });
    expect(seq(s.events)).toEqual([LIVE_WORKER_RPC.claim]);
  });
  it("선점 RPC 오류 → claim_error, 외부 호출 0", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.claim]: () => "throw" });
    expect((await runThreadsLiveOnce(deps(s.client, http(s.events)))).status).toBe("claim_error");
    expect(s.events.filter((e) => e.kind === "http")).toHaveLength(0);
  });
});

describe("행복 경로", () => {
  it("요청 전 기록 → 컨테이너 ID 커밋 → 상태 → 재검사 → publish_requested → publish 1회 → 증거", async () => {
    const s = scenario();
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
    expect(out).toEqual({ status: "published", jobId: JOB, postId: POST, permalink: PERMALINK, urlConfirmed: true });
    expect(seq(s.events)).toEqual([
      LIVE_WORKER_RPC.claim,
      LIVE_WORKER_RPC.context,
      "advance:container_requested",
      "http:create",
      "advance:container_created",
      "http:status",
      "advance:ready",
      LIVE_WORKER_RPC.context,
      LIVE_WORKER_RPC.requestPublish,
      "http:publish",
      "http:permalink",
      "complete:published",
    ]);
    const created = s.events.find((e) => e.kind === "rpc" && e.params.p_to_phase === "container_created") as Extract<Ev, { kind: "rpc" }>;
    expect(created.params.p_provider_container_id).toBe(CONTAINER);
    const ready = s.events.find((e) => e.kind === "rpc" && e.params.p_to_phase === "ready") as Extract<Ev, { kind: "rpc" }>;
    expect(ready.params.p_container_status).toBe("FINISHED");
    const done = completes(s.events)[0];
    expect(done?.params).toMatchObject({ p_external_post_id: POST, p_external_url: PERMALINK, p_external_account_id: ACC, p_issues: [] });
    // credential은 실행 시점에 두 번(생성 전·publish 전) 읽는다
    expect(s.events.filter((e) => e.kind === "rpc" && e.fn === "distribution_read_channel_credential")).toHaveLength(2);
    noToken(out, s.events.filter((e) => e.kind === "rpc"));
  });
  it("IN_PROGRESS는 processing으로 기록하고 FINISHED까지 제한 횟수 안에서 조회", async () => {
    const s = scenario();
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { status: [{ status: 200, body: { status: "IN_PROGRESS" } }, { status: 200, body: { status: "FINISHED" } }] })));
    expect(out.status).toBe("published");
    expect(seq(s.events).slice(4, 9)).toEqual(["advance:container_created", "http:status", "advance:processing", "http:status", "advance:ready"]);
  });
  it("permalink 실패는 게시 실패가 아니다(외부 ID만으로 published + 경고)", async () => {
    const s = scenario();
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { permalink: [{ status: 500 }] })));
    expect(out).toEqual({ status: "published", jobId: JOB, postId: POST, permalink: null, urlConfirmed: false });
    expect(completes(s.events)[0]?.params).toMatchObject({ p_external_post_id: POST, p_external_url: null, p_issues: [PERMALINK_UNCONFIRMED_ISSUE] });
  });
  it("다른 작업과 같은 게시물(complete → unknown)은 evidence_conflict", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.complete]: () => ({ data: "unknown", error: null }) });
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toEqual({ status: "evidence_conflict", jobId: JOB, postId: POST });
  });
});

describe("컨테이너 ID 선기록", () => {
  it("container_created 기록 거절 → 상태 조회·publish 없이 시도 실패", async () => {
    const s = scenario({
      [LIVE_WORKER_RPC.advance]: (p) => (p.p_to_phase === "container_created" ? { data: null, error: { code: "55P03", message: "LEASE_NOT_HELD: x" } } : { data: 1, error: null }),
    });
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
    expect(out).toMatchObject({ status: "failed", code: "LIVE_CONTAINER_UNRECORDED", stage: "container_created" });
    expect(httpCount(s.events, "status")).toBe(0);
    expect(httpCount(s.events, "publish")).toBe(0);
  });
  it("container_created 기록 응답 유실 → interrupted, 더 진행하지 않음", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.advance]: (p) => (p.p_to_phase === "container_created" ? "throw" : { data: 1, error: null }) });
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
    expect(out).toMatchObject({ status: "interrupted", stage: "container_created" });
    expect(httpCount(s.events, "publish")).toBe(0);
    expect(completes(s.events)).toHaveLength(0);
  });
  it("container_requested 기록 실패 → 컨테이너 생성 요청을 보내지 않음", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.advance]: () => "throw" });
    expect((await runThreadsLiveOnce(deps(s.client, http(s.events)))).status).toBe("interrupted");
    expect(httpCount(s.events, "create")).toBe(0);
  });
  it("재개(resumed) 작업은 기록된 컨테이너를 쓰고 새로 만들지 않는다", async () => {
    const s = scenario(
      { [LIVE_WORKER_RPC.claim]: () => ({ data: { claimed: true, job_id: JOB, attempt_id: ATT, attempt_no: 1, resumed: true }, error: null }) },
      [{ phase_reached: "processing", provider_container_id: CONTAINER, container_status: "IN_PROGRESS" }],
    );
    // 두 번째 context는 scenario 상태(ready + 컨테이너)를 따른다 — 재개 시 컨테이너는 이미 기록됐으므로 advance가 갱신하지 않는다
    const s2 = { ...s };
    const out = await runThreadsLiveOnce(
      deps(
        {
          rpc: (fn, p) =>
            fn === LIVE_WORKER_RPC.context && s.events.filter((e) => e.kind === "rpc" && e.fn === fn).length >= 1
              ? (s.events.push({ kind: "rpc", fn, params: p }), Promise.resolve({ data: okCtx({ phase_reached: "ready", provider_container_id: CONTAINER, container_status: "FINISHED" }), error: null }))
              : s2.client.rpc(fn, p),
        },
        http(s.events),
      ),
    );
    expect(out.status).toBe("published");
    expect(httpCount(s.events, "create")).toBe(0);
    expect(seq(s.events)).not.toContain("advance:container_requested");
  });
  it("컨테이너 ERROR/EXPIRED → 시도 실패(auto), publish 없음", async () => {
    for (const st of ["ERROR", "EXPIRED"]) {
      const s = scenario();
      const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { status: [{ status: 200, body: { status: st } }] })));
      expect(out).toMatchObject({ status: "failed", code: `THREADS_CONTAINER_${st}` });
      expect(completes(s.events)[0]?.params).toMatchObject({ p_retry_policy: "auto" });
      expect(httpCount(s.events, "publish")).toBe(0);
    }
  });
  it("조회 횟수 소진 → THREADS_CONTAINER_NOT_READY, publish 없음", async () => {
    const s = scenario();
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { status: [{ status: 503 }] })));
    expect(out).toMatchObject({ status: "failed", code: "THREADS_CONTAINER_NOT_READY" });
    expect(httpCount(s.events, "status")).toBe(3);
    expect(httpCount(s.events, "publish")).toBe(0);
  });
  it("컨테이너 생성 확정 거절은 never, 응답 유실은 auto(publish 전이라 공개 글 없음)", async () => {
    const s = scenario();
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events, { create: [{ status: 400, body: { error: { message: "x", code: 100 } } }] })))).toMatchObject({ status: "failed", code: "THREADS_CONTAINER_REJECTED" });
    expect(completes(s.events)[0]?.params.p_retry_policy).toBe("never");
    const s2 = scenario();
    expect(await runThreadsLiveOnce(deps(s2.client, http(s2.events, { create: ["hang"] })))).toMatchObject({ status: "failed", code: "THREADS_CONTAINER_TIMEOUT" });
    expect(completes(s2.events)[0]?.params.p_retry_policy).toBe("auto");
  });
});

describe("실행 시점 재검사", () => {
  it("첫 재검사 문제(live gate·연결) → 시도 실패, 외부 호출 0", async () => {
    for (const problem of ["live_gate_closed", "reauth_required", "connection_revoked", "owner_not_admin"]) {
      const s = scenario({}, [{ ok: false, problem }]);
      const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
      expect(out).toMatchObject({ status: "failed", code: `LIVE_PRECHECK_${problem.toUpperCase()}`, stage: "context" });
      expect(s.events.filter((e) => e.kind === "http")).toHaveLength(0);
    }
  });
  it("publish 직전 승인 철회·보류 → publish 없이 실패", async () => {
    for (const problem of ["approval_revoked", "stale", "archived"]) {
      const s = scenario({}, [{}, { ok: false, problem }]);
      const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
      expect(out).toMatchObject({ status: "failed", code: `LIVE_PRECHECK_${problem.toUpperCase()}`, stage: "pre_publish" });
      expect(httpCount(s.events, "publish")).toBe(0);
      expect(seq(s.events)).not.toContain(LIVE_WORKER_RPC.requestPublish);
    }
  });
  it("publish 직전 취소 요청 → cancelled(publish 없음)", async () => {
    const s = scenario({}, [{}, { ok: false, problem: "cancel_requested" }]);
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toEqual({ status: "cancelled", jobId: JOB, stage: "pre_publish" });
    expect(httpCount(s.events, "publish")).toBe(0);
  });
  it("최종 승인 RPC가 CANCEL_REQUESTED로 거절되면 cancelled", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.requestPublish]: () => ({ data: null, error: { code: "23514", message: "CANCEL_REQUESTED: do not send" } }) });
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toMatchObject({ status: "cancelled", stage: "publish_requested" });
    expect(httpCount(s.events, "publish")).toBe(0);
  });
  it("최종 승인 RPC는 기대 컨테이너·연결을 넘기고, 한 번만 부른다", async () => {
    const s = scenario();
    await runThreadsLiveOnce(deps(s.client, http(s.events)));
    const reqs = s.events.filter((e): e is Extract<Ev, { kind: "rpc" }> => e.kind === "rpc" && e.fn === LIVE_WORKER_RPC.requestPublish);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]?.params).toEqual({ p_job_id: JOB, p_attempt_id: ATT, p_worker_id: "threads-live-test", p_expected_container_id: CONTAINER, p_expected_connection_id: CONN, p_lease_seconds: 120 });
    // publish_requested는 최종 승인 RPC 안에서만 기록한다(워커가 advance로 직접 기록하지 않음)
    expect(seq(s.events)).not.toContain("advance:publish_requested");
  });
  it("최종 승인 거부(authorized:false) → publish 없이 시도 종료", async () => {
    for (const problem of ["approval_revoked", "stale", "archived", "live_gate_closed", "connection_revoked", "owner_not_admin", "connection_changed"]) {
      const s = scenario({ [LIVE_WORKER_RPC.requestPublish]: () => ({ data: { authorized: false, problem }, error: null }) });
      const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
      expect(out).toMatchObject({ status: "failed", code: `LIVE_PRECHECK_${problem.toUpperCase()}`, stage: "publish_requested" });
      expect(completes(s.events)[0]?.params).toMatchObject({ p_outcome: "failed", p_retry_policy: "operator_only" });
      expect(httpCount(s.events, "publish")).toBe(0);
    }
    const c = scenario({ [LIVE_WORKER_RPC.requestPublish]: () => ({ data: { authorized: false, problem: "cancel_requested" }, error: null }) });
    expect(await runThreadsLiveOnce(deps(c.client, http(c.events)))).toEqual({ status: "cancelled", jobId: JOB, stage: "publish_requested" });
    expect(httpCount(c.events, "publish")).toBe(0);
  });
  it("최종 승인 응답이 애매하면(형식 불명) publish를 보내지 않는다", async () => {
    for (const data of [{ authorized: "true", job_version: 1 }, { authorized: true }, null, [], { authorized: false }, { authorized: false, problem: "X Y" }]) {
      const s = scenario({ [LIVE_WORKER_RPC.requestPublish]: () => ({ data, error: null }) });
      expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toMatchObject({ status: "interrupted", stage: "publish_requested" });
      expect(httpCount(s.events, "publish")).toBe(0);
      expect(completes(s.events)).toHaveLength(0);
    }
  });
  it("최종 승인 RPC 오류(lease 상실 등) → publish 없이 실패", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.requestPublish]: () => ({ data: null, error: { code: "55P03", message: "LEASE_NOT_HELD: x" } }) });
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toMatchObject({ status: "failed", code: "LIVE_STEP_FAILED", stage: "publish_requested" });
    expect(httpCount(s.events, "publish")).toBe(0);
  });
  it("publish 직전 연결 credential 철회 → publish 없이 실패", async () => {
    let reads = 0;
    const s = scenario({
      distribution_read_channel_credential: () =>
        ++reads === 1 ? { data: [envelopeRow()], error: null } : { data: null, error: { code: "55000", message: "CONNECTION_REVOKED: connection was revoked" } },
    });
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
    expect(out).toMatchObject({ status: "failed", code: "LIVE_CREDENTIAL_REAUTH_REVOKED", stage: "credential" });
    expect(httpCount(s.events, "publish")).toBe(0);
  });
  it("credential 계정이 작업 대상 계정과 다르면 실패", async () => {
    const s = scenario({}, [{ external_account_id: "17841400000000099" }]);
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toMatchObject({ status: "failed", code: "LIVE_CREDENTIAL_ACCOUNT_MISMATCH" });
    expect(s.events.filter((e) => e.kind === "http")).toHaveLength(0);
  });
  it("본문이 Threads 규칙에 맞지 않으면 never로 실패, 외부 호출 0", async () => {
    const s = scenario({}, [{ body: "x".repeat(501) }]);
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events)))).toMatchObject({ status: "failed", code: "LIVE_INVALID_TEXT" });
    expect(completes(s.events)[0]?.params.p_retry_policy).toBe("never");
    expect(s.events.filter((e) => e.kind === "http")).toHaveLength(0);
  });
  it("최종 승인 RPC 응답 유실 → publish를 보내지 않음", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.requestPublish]: () => "throw" });
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
    expect(out).toMatchObject({ status: "interrupted", stage: "publish_requested" });
    expect(httpCount(s.events, "publish")).toBe(0);
  });
});

describe("publish 결과 — 애매하면 다시 보내지 않는다", () => {
  it("timeout → unknown, publish 1회", async () => {
    const s = scenario();
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { publish: ["hang"] })));
    expect(out).toEqual({ status: "unknown", jobId: JOB, code: "THREADS_PUBLISH_TIMEOUT" });
    expect(httpCount(s.events, "publish")).toBe(1);
    expect(httpCount(s.events, "permalink")).toBe(0);
    expect(completes(s.events).map((c) => c.params.p_outcome)).toEqual(["unknown"]);
  });
  it("5xx·2xx 형식 오류 → unknown, publish 1회", async () => {
    for (const r of [{ status: 502 }, { status: 200, body: {} }]) {
      const s = scenario();
      expect((await runThreadsLiveOnce(deps(s.client, http(s.events, { publish: [r] })))).status).toBe("unknown");
      expect(httpCount(s.events, "publish")).toBe(1);
    }
  });
  it("명시 거절(4xx) → failed(never), auth → operator_only — auto 아님", async () => {
    const s = scenario();
    expect(await runThreadsLiveOnce(deps(s.client, http(s.events, { publish: [{ status: 400, body: { error: { message: "x", code: 100 } } }] })))).toMatchObject({ status: "failed", code: "THREADS_PUBLISH_REJECTED", stage: "publish" });
    expect(completes(s.events)[0]?.params).toMatchObject({ p_retry_policy: "never", p_error: { autoRetry: false } });
    const s2 = scenario();
    expect(await runThreadsLiveOnce(deps(s2.client, http(s2.events, { publish: [{ status: 401, body: { error: { message: "x", code: 190 } } }] })))).toMatchObject({ code: "THREADS_PUBLISH_AUTH" });
    expect(completes(s2.events)[0]?.params.p_retry_policy).toBe("operator_only");
  });
  it("unknown 기록 실패 → uncertain(재전송 없음)", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.complete]: () => "throw" });
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { publish: [{ status: 503 }] })));
    expect(out).toMatchObject({ status: "uncertain", stage: "complete", postId: null });
    expect(httpCount(s.events, "publish")).toBe(1);
  });
  it("게시 확인 후 결과 반영 유실 → late evidence 보존 + uncertain, 재게시 없음", async () => {
    const s = scenario({ [LIVE_WORKER_RPC.complete]: () => "throw" });
    const out = await runThreadsLiveOnce(deps(s.client, http(s.events)));
    expect(out).toEqual({ status: "uncertain", jobId: JOB, stage: "complete", postId: POST, lateEvidence: "recorded" });
    expect(httpCount(s.events, "publish")).toBe(1);
    const late = s.events.find((e) => e.kind === "rpc" && e.fn === LIVE_WORKER_RPC.lateEvidence) as Extract<Ev, { kind: "rpc" }>;
    expect(late.params).toMatchObject({ p_job_id: JOB, p_external_post_id: POST, p_external_url: PERMALINK, p_external_account_id: ACC, p_attempt_no: 1 });
  });
  it("토큰은 RPC 인자·결과 어디에도 없다(모든 경로)", async () => {
    for (const publish of [[{ status: 200, body: { id: POST } }], ["hang"], [{ status: 400, body: { error: { message: TOKEN, code: 1 } } }]] as HttpReply[][]) {
      const s = scenario();
      const out = await runThreadsLiveOnce(deps(s.client, http(s.events, { publish })));
      noToken(out, s.events);
    }
  });
});

describe("경계(소스)", () => {
  const src = readFileSync("src/server/distribution/live/threads-worker.ts", "utf8");
  it("기본 fetch·OAuth·스케줄러를 쓰지 않는다", () => {
    expect(src).not.toMatch(/globalThis\.fetch|\bfetch\(/);
    expect(src).not.toMatch(/threads\/oauth|setInterval|process\.env/);
  });
  it("publish 호출은 한 곳뿐(재전송 루프 없음)", () => {
    expect(src.match(/publishContainer\(/g)).toHaveLength(1);
  });
});
