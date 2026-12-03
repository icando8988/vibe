/**
 * RUN-THREADS-LIVE-ENTRYPOINT-R1 — Threads 텍스트 live 수동 실행 진입점(모의 deps·모의 워커 + 실제 워커·모의 RPC/HTTP).
 * 실제 Supabase·Threads/Meta 호출 없음. env는 시험 객체로만 넘긴다(process.env 미사용). 비밀값은 실행마다 만든 임시 값.
 * globalThis.fetch 0회, console 0회.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseServiceClient: () => {
    throw new Error("시험에서 실제 service client를 만들면 안 된다");
  },
}));

import {
  handleThreadsRun,
  threadsPollGapSeconds,
  threadsProviderBudgetSeconds,
  threadsRunBodyOf,
  THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS,
  THREADS_BODY_PROBE_TIMEOUT_MS,
  THREADS_RUNNER_ENV,
  THREADS_RUNNER_LIMITS,
  THREADS_RUNNER_SECRET_MIN_LENGTH,
  type ThreadsRunnerDeps,
  type ThreadsRunnerWorkerDeps,
} from "@/server/distribution/live/threads-runner";
import { composeThreadsWorkerDeps } from "@/server/distribution/live/threads-runtime";
import type { ThreadsLiveResult, ThreadsLiveWorkerDeps } from "@/server/distribution/live/threads-worker";
import type { RpcClient } from "@/server/distribution/write-runner";

const SECRET = randomBytes(24).toString("hex"); // 48자
const ENV = { [THREADS_RUNNER_ENV.enabled]: "1", [THREADS_RUNNER_ENV.secret]: SECRET };
const JOB = "00000000-0000-4000-8000-0000000000c1";
const URL_ = "https://vibe.example.test/api/distribution/live/threads/run";
const globalFetch = vi.spyOn(globalThis, "fetch");
const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
afterAll(() => {
  expect(globalFetch).not.toHaveBeenCalled();
  for (const s of consoleSpies) expect(s).not.toHaveBeenCalled();
});

type ReqInit = { url?: string; body?: string | ReadableStream<Uint8Array>; headers?: Record<string, string> };
const req = (auth: string | null = `Bearer ${SECRET}`, init: ReqInit = {}) =>
  new Request(init.url ?? URL_, {
    method: "POST",
    headers: { ...(auth === null ? {} : { authorization: auth }), ...(init.headers ?? {}) },
    ...(init.body !== undefined ? { body: init.body, duplex: "half" } : {}),
  } as RequestInit);

/** 계수 스트림: pull 횟수·cancel 여부를 센다. chunks를 차례로 내보낸 뒤 close(never면 아무것도 내보내지 않고 열린 채로 둔다). */
function countingStream(chunks: Uint8Array[] | "never" | "error") {
  const n = { pulls: 0, cancelled: false };
  let i = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        n.pulls += 1;
        if (chunks === "never") return new Promise<void>(() => undefined);
        if (chunks === "error") return c.error(new Error("stream broken"));
        if (i < chunks.length) c.enqueue(chunks[i++] as Uint8Array);
        else c.close();
      },
      cancel() {
        n.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { n, stream };
}
const bytes = (s: string) => new TextEncoder().encode(s);

/** 모의 워커 harness: build·run 횟수. */
function harness(result: ThreadsLiveResult | (() => Promise<ThreadsLiveResult>) = { status: "idle" }) {
  const calls = { build: 0, run: [] as ThreadsLiveWorkerDeps[] };
  const base: ThreadsRunnerWorkerDeps = {
    getClient: () => null,
    getKeyring: () => ({ status: "not_configured" }),
    http: { fetch: async () => new Response(null), timeoutMs: THREADS_RUNNER_LIMITS.providerTimeoutMs },
    workerId: () => "threads-live-run-test",
  };
  const deps: ThreadsRunnerDeps = {
    buildWorkerDeps: () => {
      calls.build += 1;
      return base;
    },
    run: async (d) => {
      calls.run.push(d);
      return typeof result === "function" ? result() : result;
    },
  };
  return { calls, base, deps };
}

/** 실제 워커 + 실제 조립(composeThreadsWorkerDeps) + 계수 RPC·HTTP. 하위 호출이 하나라도 일어나면 숫자로 드러난다. */
function realHarness(rpcData: (fn: string) => { data: unknown; error: unknown } = () => ({ data: { claimed: false }, error: null })) {
  const n = { build: 0, getClient: 0, getKeyring: 0, rpc: [] as Array<{ fn: string; params: Record<string, unknown> }>, http: 0 };
  const client: RpcClient = {
    rpc: async (fn, params) => {
      n.rpc.push({ fn, params: params as Record<string, unknown> });
      return rpcData(fn);
    },
  };
  const deps: ThreadsRunnerDeps = {
    buildWorkerDeps: () => {
      n.build += 1;
      return composeThreadsWorkerDeps({
        getClient: () => {
          n.getClient += 1;
          return client;
        },
        getKeyring: () => {
          n.getKeyring += 1;
          return { status: "ok", keys: new Map(), primaryVersion: "v1" } as unknown as ReturnType<ThreadsRunnerWorkerDeps["getKeyring"]>;
        },
        fetch: async () => {
          n.http += 1;
          return new Response("{}", { status: 500 });
        },
        randomHex: () => "0123456789abcdef",
      });
    },
  };
  return { n, deps };
}
const zero = (n: ReturnType<typeof realHarness>["n"]) => [n.build, n.getClient, n.getKeyring, n.rpc.length, n.http];

describe("기본 닫힘(404, deps 조립·client·RPC·HTTP 0)", () => {
  it("enabled가 정확히 \"1\"이 아니면 404 — 올바른 인증이 있어도", async () => {
    const h = realHarness();
    const bodies = new Set<string>();
    for (const v of [undefined, "", "0", "true", "TRUE", " 1", "1 ", "01", "yes"]) {
      const r = await handleThreadsRun(req(), { ...ENV, [THREADS_RUNNER_ENV.enabled]: v }, h.deps);
      expect(r.status, String(v)).toBe(404);
      expect(r.headers.get("cache-control")).toBe("no-store");
      bodies.add(await r.text());
    }
    expect([...bodies]).toEqual(['{"status":"not_found"}']);
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  });
  it("비밀값 없음·31자·공백 포함 → 404, 꺼짐과 같은 본문·헤더", async () => {
    const h = realHarness();
    const off = await handleThreadsRun(req(), { [THREADS_RUNNER_ENV.enabled]: "0", [THREADS_RUNNER_ENV.secret]: SECRET }, h.deps);
    const offText = await off.text();
    for (const s of [undefined, "", "a".repeat(31), `${"a".repeat(20)} ${"b".repeat(20)}`, `${"a".repeat(40)}\t`, `${"a".repeat(20)}\n${"b".repeat(20)}`]) {
      const auth = s && !/[\r\n]/.test(s) ? `Bearer ${s}` : null; // 줄바꿈은 헤더 값으로 보낼 수 없다
      const r = await handleThreadsRun(req(auth), { [THREADS_RUNNER_ENV.enabled]: "1", [THREADS_RUNNER_ENV.secret]: s }, h.deps);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(offText);
      expect([...r.headers.entries()]).toEqual([...off.headers.entries()]);
    }
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  });
  it("Instagram env·비밀값은 Threads를 켜지 않는다(설정 분리)", async () => {
    const h = realHarness();
    const igEnv = { DISTRIBUTION_INSTAGRAM_LIVE_ENABLED: "1", DISTRIBUTION_INSTAGRAM_RUNNER_SECRET: SECRET };
    const r = await handleThreadsRun(req(), igEnv, h.deps);
    expect([r.status, await r.text()]).toEqual([404, '{"status":"not_found"}']);
    expect(THREADS_RUNNER_ENV).toEqual({ enabled: "DISTRIBUTION_THREADS_LIVE_ENABLED", secret: "DISTRIBUTION_THREADS_RUNNER_SECRET" });
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  });
  it("정확히 32자 비밀은 쓸 수 있다(경계)", async () => {
    expect(THREADS_RUNNER_SECRET_MIN_LENGTH).toBe(32);
    const s32 = "k".repeat(32);
    const h = harness();
    const r = await handleThreadsRun(req(`Bearer ${s32}`), { [THREADS_RUNNER_ENV.enabled]: "1", [THREADS_RUNNER_ENV.secret]: s32 }, h.deps);
    expect(r.status).toBe(200);
  });
});

describe("인증(401, deps 조립·client·RPC·HTTP 0)", () => {
  it("헤더 없음·Basic·소문자 bearer·값 다름·길이 다름·이중 공백·Bearer만", async () => {
    const h = realHarness();
    for (const a of [null, `Basic ${SECRET}`, `bearer ${SECRET}`, `Bearer ${SECRET.slice(0, -1)}x`, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, `Bearer  ${SECRET}`, "Bearer", `Bearer ${SECRET} extra`]) {
      const r = await handleThreadsRun(req(a), ENV, h.deps);
      expect(r.status, String(a)).toBe(401);
      expect(await r.text()).toBe('{"status":"unauthorized"}');
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  });
  it("인증 실패가 본문·쿼리보다 먼저다(잘못된 인증 + 본문 → 401)", async () => {
    const h = realHarness();
    const r = await handleThreadsRun(req("Bearer wrong", { url: `${URL_}?jobId=${JOB}`, body: JSON.stringify({ jobId: JOB }) }), ENV, h.deps);
    expect(r.status).toBe(401);
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("요청 형태(400, deps 조립·client·RPC·HTTP 0) — 작업·계정·본문 선택값을 받지 않는다", () => {
  const cases: Array<[string, ReqInit]> = [
    ["쿼리 jobId", { url: `${URL_}?jobId=${JOB}` }],
    ["쿼리 accountId", { url: `${URL_}?accountId=17841400000000001` }],
    ["빈 쿼리 표시(?)만", { url: `${URL_}?` }],
    ["JSON 본문 jobId(content-length 선언)", { body: JSON.stringify({ jobId: JOB }), headers: { "content-type": "application/json", "content-length": String(JSON.stringify({ jobId: JOB }).length) } }],
    ["본문 text(content-length 선언)", { body: "publish this text", headers: { "content-length": "17" } }],
    ["본문 chunked(transfer-encoding 선언)", { body: "x", headers: { "transfer-encoding": "chunked" } }],
    ["content-length 헤더만 양수", { headers: { "content-length": "5" } }],
    ["쿼리 + 본문", { url: `${URL_}?text=hi`, body: "x", headers: { "content-length": "1" } }],
  ];
  for (const [name, init] of cases) {
    it(name, async () => {
      const h = realHarness();
      const r = await handleThreadsRun(req(`Bearer ${SECRET}`, init), ENV, h.deps);
      expect(r.status).toBe(400);
      expect(await r.text()).toBe('{"status":"bad_request"}');
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
    });
  }
  it("본문 없는 POST(content-length: 0 포함)는 받는다", async () => {
    for (const init of [{}, { headers: { "content-length": "0" } }]) {
      const h = harness();
      const r = await handleThreadsRun(req(`Bearer ${SECRET}`, init), ENV, h.deps);
      expect(r.status).toBe(200);
      expect([h.calls.build, h.calls.run.length]).toEqual([1, 1]);
    }
  });
});

describe("R2 — 선언 헤더 없는 본문도 거절(QA O1, deps 조립·client·키링·RPC·HTTP 0)", () => {
  const reject400 = async (r: Response, h: ReturnType<typeof realHarness>) => {
    expect(r.status).toBe(400);
    expect(await r.text()).toBe('{"status":"bad_request"}');
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  };
  it("문자열 본문, content-length·transfer-encoding 없음 → 400", async () => {
    for (const body of [JSON.stringify({ jobId: JOB, leaseSeconds: 999, liveEnabled: false, text: "hi" }), "x", " "]) {
      const h = realHarness();
      const r0 = req(`Bearer ${SECRET}`, { body });
      expect([r0.headers.get("content-length"), r0.headers.get("transfer-encoding")]).toEqual([null, null]);
      await reject400(await handleThreadsRun(r0, ENV, h.deps), h);
    }
  });
  it("ReadableStream 본문(여러 조각), 선언 없음 → 400, 첫 조각만 엿보고 cancel(끝까지 읽지 않음)", async () => {
    const s = countingStream([bytes('{"jobId":"'), bytes(JOB), bytes('"}'), bytes("tail")]);
    const h = realHarness();
    const r0 = req(`Bearer ${SECRET}`, { body: s.stream });
    expect([r0.headers.get("content-length"), r0.headers.get("transfer-encoding")]).toEqual([null, null]);
    await reject400(await handleThreadsRun(r0, ENV, h.deps), h);
    expect(s.n.pulls).toBe(1);
    expect(s.n.cancelled).toBe(true);
  });
  it("0바이트 조각 뒤 실제 바이트 → 400(빈 조각은 본문 없음으로 치지 않는다)", async () => {
    const s = countingStream([new Uint8Array(0), new Uint8Array(0), bytes("x"), bytes("y")]);
    const h = realHarness();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: s.stream }), ENV, h.deps), h);
    expect(s.n.pulls).toBe(3);
    expect(s.n.cancelled).toBe(true);
  });
  it("content-length: 0을 선언했지만 실제 바이트가 있는 스트림 → 400", async () => {
    const s = countingStream([bytes("x")]);
    const h = realHarness();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: s.stream, headers: { "content-length": "0" } }), ENV, h.deps), h);
    expect(s.n.cancelled).toBe(true);
  });
  it("끝나지 않는 스트림(바이트 없음·close 없음) → 제한 시간 뒤 400, cancel", async () => {
    expect(THREADS_BODY_PROBE_TIMEOUT_MS).toBe(1000);
    const s = countingStream("never");
    const h = realHarness();
    const t0 = Date.now();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: s.stream }), ENV, h.deps), h);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(THREADS_BODY_PROBE_TIMEOUT_MS - 50);
    expect(s.n.cancelled).toBe(true);
  });
  it("R3: 0바이트 조각을 동기적으로 끝없이 내는 스트림 → 상한 횟수만 pull하고 cancel, 400(타이머 없이 끝남)", async () => {
    expect(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS).toBe(16);
    // 안전장치: 상한이 없으면 타이머가 굶어 테스트가 멈춘다. 그 대신 SAFETY번째 pull에서 스트림이 스스로 오류를 내
    // (역시 마이크로태스크만으로) 판정을 끝내게 하고, pull 횟수 단언으로 실패를 드러낸다 — 시간·타이머에 기대지 않는다.
    const SAFETY = 100_000;
    const n = { pulls: 0, cancelled: false, afterCancel: 0 };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          n.pulls += 1;
          if (n.cancelled) n.afterCancel += 1;
          if (n.pulls >= SAFETY) return c.error(new Error("safety stop"));
          c.enqueue(new Uint8Array(0)); // 동기·0바이트·끝없음
        },
        cancel() {
          n.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const h = realHarness();
    const t0 = Date.now();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: stream }), ENV, h.deps), h);
    expect(n.pulls).toBe(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS);
    expect(n.cancelled).toBe(true);
    expect(n.afterCancel).toBe(0);
    expect(Date.now() - t0).toBeLessThan(THREADS_BODY_PROBE_TIMEOUT_MS); // 시간 제한 경로가 아니라 횟수 상한 경로
  });
  it("R3: 상한 경계 — 0바이트 조각 (상한-1)개 뒤 끝 → 200, 상한개 뒤 끝 → 400(끝을 읽기 전에 cancel)", async () => {
    const empties = (k: number) => Array.from({ length: k }, () => new Uint8Array(0));
    const below = countingStream(empties(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS - 1));
    const ok = harness();
    const r = await handleThreadsRun(req(`Bearer ${SECRET}`, { body: below.stream }), ENV, ok.deps);
    expect(r.status).toBe(200);
    expect([ok.calls.build, ok.calls.run.length]).toEqual([1, 1]);
    expect(below.n.pulls).toBe(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS);
    const at = countingStream(empties(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS));
    const h = realHarness();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: at.stream }), ENV, h.deps), h);
    expect(at.n.pulls).toBe(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS);
    expect(at.n.cancelled).toBe(true);
  });
  it("R3: 0바이트 조각이 상한 미만으로 이어지다 끝나지 않는 스트림 → 여전히 시간 제한 뒤 400, cancel", async () => {
    const n = { pulls: 0, cancelled: false };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          n.pulls += 1;
          if (n.pulls < THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS) c.enqueue(new Uint8Array(0));
          else return new Promise<void>(() => undefined); // 그 뒤로는 데이터 없이 대기
        },
        cancel() {
          n.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const h = realHarness();
    const t0 = Date.now();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: stream }), ENV, h.deps), h);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(THREADS_BODY_PROBE_TIMEOUT_MS - 50);
    expect(n.pulls).toBe(THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS);
    expect(n.cancelled).toBe(true);
  });
  it("오류 나는 스트림 → 400", async () => {
    const h = realHarness();
    await reject400(await handleThreadsRun(req(`Bearer ${SECRET}`, { body: countingStream("error").stream }), ENV, h.deps), h);
  });
  it("이미 읽힌 본문(bodyUsed) → 400", async () => {
    const h = realHarness();
    const r0 = req(`Bearer ${SECRET}`, { body: "" });
    await r0.text();
    expect(r0.bodyUsed).toBe(true);
    await reject400(await handleThreadsRun(r0, ENV, h.deps), h);
  });
  it("빈 스트림(Next Node 런타임의 본문 없는 POST 모양)·빈 문자열·0바이트 조각만 → 200, 실행 1회", async () => {
    const inits: ReqInit[] = [
      { body: countingStream([]).stream },
      { body: countingStream([new Uint8Array(0)]).stream },
      { body: "" },
      { body: countingStream([]).stream, headers: { "content-length": "0" } },
    ];
    for (const init of inits) {
      const h = harness();
      const r = await handleThreadsRun(req(`Bearer ${SECRET}`, init), ENV, h.deps);
      expect(r.status).toBe(200);
      expect([h.calls.build, h.calls.run.length]).toEqual([1, 1]);
    }
  });
  it("본문 없는 POST의 워커 인자는 R1과 같다(runner 고정값·base deps)", async () => {
    const a = harness();
    const b = harness();
    await handleThreadsRun(req(), ENV, a.deps);
    await handleThreadsRun(req(`Bearer ${SECRET}`, { body: countingStream([]).stream }), ENV, b.deps);
    const pick = (d: ThreadsLiveWorkerDeps) => ({ liveEnabled: d.liveEnabled, leaseSeconds: d.leaseSeconds, pollIntervalMs: d.pollIntervalMs, maxPolls: d.maxPolls, worker: d.workerId?.() });
    expect(pick(b.calls.run[0] as ThreadsLiveWorkerDeps)).toEqual(pick(a.calls.run[0] as ThreadsLiveWorkerDeps));
    expect(Object.keys(b.calls.run[0] as object).sort()).toEqual(Object.keys(a.calls.run[0] as object).sort());
  });
  it("인증 실패가 엿보기보다 먼저다(잘못된 인증 + 스트림 본문 → 401, 스트림 pull 0)", async () => {
    const s = countingStream([bytes("x")]);
    const h = realHarness();
    const r = await handleThreadsRun(req("Bearer wrong", { body: s.stream }), ENV, h.deps);
    expect(r.status).toBe(401);
    expect(s.n.pulls).toBe(0);
    expect(zero(h.n)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("호출당 1회 실행", () => {
  it("통과 → deps 조립 1·워커 1, runner가 liveEnabled·시간 상수를 고정, base deps 그대로 전달", async () => {
    const h = harness();
    const r = await handleThreadsRun(req(), ENV, h.deps);
    expect([r.status, await r.text()]).toEqual([200, '{"status":"idle"}']);
    expect([h.calls.build, h.calls.run.length]).toEqual([1, 1]);
    const d = h.calls.run[0] as ThreadsLiveWorkerDeps;
    expect({ liveEnabled: d.liveEnabled, leaseSeconds: d.leaseSeconds, pollIntervalMs: d.pollIntervalMs, maxPolls: d.maxPolls }).toEqual({
      liveEnabled: true, leaseSeconds: 120, pollIntervalMs: 5000, maxPolls: 6,
    });
    expect([d.getClient, d.getKeyring, d.http, d.workerId]).toEqual([h.base.getClient, h.base.getKeyring, h.base.http, h.base.workerId]);
    expect(d.sleep).toBeUndefined();
    expect(d.now).toBeUndefined();
  });
  it("실제 워커 조립: 선점 RPC 정확히 1회(lease 120·workerId 형식), 작업 없으면 HTTP 0", async () => {
    const h = realHarness();
    const r = await handleThreadsRun(req(), ENV, h.deps);
    expect([r.status, await r.text()]).toEqual([200, '{"status":"idle"}']);
    expect([h.n.build, h.n.getClient, h.n.http]).toEqual([1, 1, 0]);
    expect(h.n.rpc).toEqual([{ fn: "distribution_claim_threads_live_job", params: { p_worker_id: "threads-live-run-0123456789abcdef", p_lease_seconds: 120 } }]);
  });
  it("실제 워커: 선점 오류(SQLSTATE·원문 포함) → 503 {status:claim_error}, 원문·SQLSTATE 미노출", async () => {
    const h = realHarness(() => ({ data: null, error: { code: "55P03", message: `lock not available ${SECRET}`, details: "row 17841400000000001" } }));
    const r = await handleThreadsRun(req(), ENV, h.deps);
    const text = await r.text();
    expect([r.status, text]).toEqual([503, '{"status":"claim_error"}']);
    for (const x of ["55P03", "lock not available", SECRET, "17841400000000001"]) expect(text).not.toContain(x);
    expect([h.n.rpc.length, h.n.http]).toEqual([1, 0]);
  });
  it("요청 본문·쿼리로 제한·작업·워커를 바꿀 수 없다(거절되고 워커 0)", async () => {
    const h = harness();
    const r = await handleThreadsRun(
      req(`Bearer ${SECRET}`, { url: `${URL_}?jobId=${JOB}&maxPolls=99&workerId=x`, body: JSON.stringify({ jobId: JOB, leaseSeconds: 999, liveEnabled: false, text: "hi" }) }),
      ENV,
      h.deps,
    );
    expect(r.status).toBe(400);
    expect([h.calls.build, h.calls.run.length]).toEqual([0, 0]);
  });
  it("조립·워커가 던지면 503 {status:error}, 메시지 없음", async () => {
    for (const deps of [
      { buildWorkerDeps: () => { throw new Error(`boom ${SECRET}`); } },
      { ...harness().deps, run: async () => { throw new Error(`boom ${SECRET}`); } },
    ] as ThreadsRunnerDeps[]) {
      const r = await handleThreadsRun(req(), ENV, deps);
      expect([r.status, await r.text()]).toEqual([503, '{"status":"error"}']);
    }
  });
  it("반복 호출은 호출마다 정확히 1회씩 실행한다(누적 없음)", async () => {
    const h = harness();
    for (let i = 0; i < 3; i++) await handleThreadsRun(req(), ENV, h.deps);
    expect([h.calls.build, h.calls.run.length]).toEqual([3, 3]);
  });
});

describe("응답: HTTP 대응과 허용 키", () => {
  const cases: Array<[ThreadsLiveResult, number, Record<string, unknown>]> = [
    [{ status: "idle" }, 200, { status: "idle" }],
    [{ status: "published", jobId: JOB, postId: "18100000000000001", permalink: "https://www.threads.net/@vibe/post/X", urlConfirmed: true }, 200, { status: "published", jobId: JOB }],
    [{ status: "cancelled", jobId: JOB, stage: "pre_publish" }, 200, { status: "cancelled", jobId: JOB, stage: "pre_publish" }],
    [{ status: "failed", jobId: JOB, code: "LIVE_PRECHECK_APPROVAL_REVOKED", stage: "pre_publish" }, 200, { status: "failed", jobId: JOB, code: "LIVE_PRECHECK_APPROVAL_REVOKED", stage: "pre_publish" }],
    [{ status: "disabled" }, 503, { status: "disabled" }],
    [{ status: "not_ready" }, 503, { status: "not_ready" }],
    [{ status: "claim_error", error: { code: "unexpected", token: "LEASE_NOT_HELD", sqlstate: "55P03" } }, 503, { status: "claim_error" }],
    [{ status: "unknown", jobId: JOB, code: "THREADS_PUBLISH_TIMEOUT" }, 503, { status: "unknown", jobId: JOB, code: "THREADS_PUBLISH_TIMEOUT" }],
    [{ status: "evidence_conflict", jobId: JOB, postId: "18100000000000001" }, 503, { status: "evidence_conflict", jobId: JOB }],
    [{ status: "interrupted", jobId: JOB, stage: "publish_requested", error: { code: "unavailable", token: null, sqlstate: "08006" } }, 503, { status: "interrupted", jobId: JOB, stage: "publish_requested" }],
    [{ status: "uncertain", jobId: JOB, stage: "complete", postId: "18100000000000001", lateEvidence: "recorded" }, 503, { status: "uncertain", jobId: JOB, stage: "complete" }],
  ];
  for (const [result, http, body] of cases) {
    it(`${result.status} → ${http}`, async () => {
      const r = await handleThreadsRun(req(), ENV, harness(result).deps);
      expect(r.status).toBe(http);
      const text = await r.text();
      expect(JSON.parse(text)).toEqual(body);
      for (const x of ["18100000000000001", "threads.net", "LEASE_NOT_HELD", "55P03", "08006", "lateEvidence", "postId"]) expect(text).not.toContain(x);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    });
  }
  it("허용 키 밖·형식 밖 값은 뺀다(모의 워커가 토큰·비밀·계정·오류 원문을 넣어도)", async () => {
    const leaky = {
      status: "failed", jobId: "not-a-uuid", code: "threads bad code https://x", stage: "Stage!", token: "THlive_secret", secret: SECRET,
      error: { message: "duplicate key value violates", sqlstate: "23505" }, postId: "1", permalink: "https://www.threads.net/@x/post/1", externalAccountId: "17841400000000001",
    } as unknown as ThreadsLiveResult;
    const r = await handleThreadsRun(req(), ENV, harness(leaky).deps);
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ status: "failed" });
    for (const x of [SECRET, "THlive_secret", "duplicate key", "23505", "threads.net", "17841400000000001", THREADS_RUNNER_ENV.enabled, THREADS_RUNNER_ENV.secret]) expect(text).not.toContain(x);
    expect(threadsRunBodyOf({ status: "weird" } as unknown as ThreadsLiveResult)).toEqual({ body: { status: "error" }, http: 503 });
    expect(threadsRunBodyOf(null as unknown as ThreadsLiveResult)).toEqual({ body: { status: "error" }, http: 503 });
  });
  it("code는 failed·unknown일 때만, publishType은 Threads에 없다", () => {
    const CODE = "THREADS_PUBLISH_HTTP_5XX";
    for (const status of ["idle", "published", "cancelled", "disabled", "not_ready", "claim_error", "evidence_conflict", "interrupted", "uncertain"]) {
      const { body } = threadsRunBodyOf({ status, jobId: JOB, code: CODE, publishType: "single" } as unknown as ThreadsLiveResult);
      expect(body.status, status).toBe(status);
      expect("code" in body, status).toBe(false);
      expect("publishType" in body, status).toBe(false);
    }
  });
  it("모든 응답 키는 허용 목록 안", () => {
    const allowed = new Set(["status", "jobId", "code", "stage"]);
    for (const [result] of cases) for (const k of Object.keys(threadsRunBodyOf(result).body)) expect(allowed.has(k)).toBe(true);
  });
});

describe("시간 상수와 산식(공급자 쪽만 — DB 시간은 포함하지 않는다)", () => {
  it("상수 고정: timeout 5000ms·조회 6회·간격 5000ms·lease 120초·route 120초", () => {
    expect(THREADS_RUNNER_LIMITS).toEqual({ providerTimeoutMs: 5000, maxPolls: 6, pollIntervalMs: 5000, leaseSeconds: 120, routeMaxDurationSeconds: 120 });
    expect(Object.isFrozen(THREADS_RUNNER_LIMITS)).toBe(true);
  });
  it("공급자 최악 70초(요청 9 × 5초 + 대기 5 × 5초) < route 120초", () => {
    expect(threadsProviderBudgetSeconds()).toEqual({ requests: 9, seconds: 70 });
    expect(threadsProviderBudgetSeconds().seconds).toBeLessThan(THREADS_RUNNER_LIMITS.routeMaxDurationSeconds);
  });
  it("연속 실패 조회 구간(lease 갱신 없음) 55초 ≤ lease 120초, lease는 DB 허용 범위 30..900", () => {
    expect(threadsPollGapSeconds()).toBe(55);
    expect(threadsPollGapSeconds()).toBeLessThanOrEqual(THREADS_RUNNER_LIMITS.leaseSeconds);
    expect(THREADS_RUNNER_LIMITS.leaseSeconds).toBeGreaterThanOrEqual(30);
    expect(THREADS_RUNNER_LIMITS.leaseSeconds).toBeLessThanOrEqual(900);
  });
  it("대조: 워커 기본값(조회 10회·간격 2초)과 client 기본 timeout 15초면 연속 실패 168초 > lease 120 — 고정값을 주는 근거", () => {
    const dflt = { providerTimeoutMs: 15000, maxPolls: 10, pollIntervalMs: 2000 };
    expect(threadsPollGapSeconds(dflt)).toBe(168);
    expect(threadsProviderBudgetSeconds(dflt).seconds).toBe(213);
  });
});

describe("런타임 조립(composeThreadsWorkerDeps — 실제 런타임은 만들지 않는다)", () => {
  const client: RpcClient = { rpc: async () => ({ data: null, error: null }) };
  it("HTTP timeout 5000ms, fetch 그대로, workerId 형식(DB 규칙)·호출마다 새 값·한 실행 안에서는 같은 값", () => {
    const f = async () => new Response(null);
    const a = composeThreadsWorkerDeps({ getClient: () => client, getKeyring: () => ({ status: "not_configured" }), fetch: f });
    const b = composeThreadsWorkerDeps({ getClient: () => client, getKeyring: () => ({ status: "not_configured" }), fetch: f });
    expect(a.http).toEqual({ fetch: f, timeoutMs: 5000 });
    const ida = a.workerId?.() as string;
    expect(ida).toMatch(/^threads-live-run-[0-9a-f]{16}$/);
    expect(ida).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
    expect(a.workerId?.()).toBe(ida);
    expect(b.workerId?.()).not.toBe(ida);
    expect(Object.keys(a).sort()).toEqual(["getClient", "getKeyring", "http", "workerId"]);
  });
});

describe("소스 경계", () => {
  const route = readFileSync("src/app/api/distribution/live/threads/run/route.ts", "utf8");
  const runner = readFileSync("src/server/distribution/live/threads-runner.ts", "utf8");
  const runtime = readFileSync("src/server/distribution/live/threads-runtime.ts", "utf8");
  const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  it("route: POST만, server-only, force-dynamic, maxDuration 리터럴 = THREADS_RUNNER_LIMITS.routeMaxDurationSeconds", () => {
    expect(code(route)).toMatch(/^import "server-only";$/m);
    expect(code(route)).toMatch(/export const dynamic = "force-dynamic";/);
    expect(Number(/export const maxDuration = (\d+);/.exec(code(route))?.[1])).toBe(THREADS_RUNNER_LIMITS.routeMaxDurationSeconds);
    const handlers = [...code(route).matchAll(/export (?:async )?function (\w+)|export const (GET|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((m) => m[1] ?? m[2]);
    expect(handlers).toEqual(["POST"]);
    expect(code(route)).not.toMatch(/request\.(json|text|formData|body|arrayBuffer|blob)|searchParams|nextUrl/);
    expect(code(route)).not.toMatch(/instagram/i);
  });
  it("runner: 고정 시간 비교, process.env·console·본문 읽기 없음, Instagram 설정 미사용", () => {
    expect(code(runner)).toMatch(/timingSafeEqual\(digest\(given\), digest\(secret\)\)/);
    expect(code(runner)).not.toMatch(/process\.env|console\.|\.(json|text|formData|arrayBuffer|blob|bytes|clone|tee|pipeTo|pipeThrough)\(|searchParams/);
    // R2: request.body는 bareRequest 안 한 곳에서만 보고(존재 확인 → 첫 조각 엿보기), getReader도 한 곳뿐이다.
    expect([...code(runner).matchAll(/request\.body\b/g)].length).toBe(1);
    expect([...code(runner).matchAll(/\.getReader\(/g)].length).toBe(1);
    expect([...code(runner).matchAll(/reader\.read\(/g)].length).toBe(1);
    expect(code(runner)).not.toMatch(/instagram|INSTAGRAM|IG_/);
    // 검사 순서: 활성 → 인증 → 요청 형태 → 조립
    const c = code(runner);
    const idx = ["activeSecret(env)", "timingSafeEqual(", "bareRequest(request)", "deps.buildWorkerDeps()"].map((s) => c.indexOf(s, c.indexOf("export async function handleThreadsRun")));
    expect(idx.every((v) => v > 0)).toBe(true);
    expect([...idx].sort((x, y) => x - y)).toEqual(idx);
  });
  it("runtime: server-only, 로그 없음, 세션 actor·Instagram·Storage 미사용", () => {
    expect(code(runtime)).toMatch(/^import "server-only";$/m);
    expect(code(runtime)).not.toMatch(/console\.|resolveActor|requireDistributionActor|instagram|storage|getMediaDeps/i);
  });
});
