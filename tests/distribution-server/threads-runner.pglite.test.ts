/**
 * RUN-THREADS-LIVE-ENTRYPOINT-R1 — Threads live 수동 실행 진입점 → 실제 Threads 워커 → 실제 migration 함수 왕복(PGlite 대역).
 * `PGLITE_PROJECT`가 있을 때만 실행(평소 npm test에서는 건너뜀 — 통과로 세지 않음).
 * 실행: PGLITE_PROJECT=<dir> npx vitest run tests/distribution-server/threads-runner.pglite.test.ts
 * 조립: handleThreadsRun(실제) → composeThreadsWorkerDeps(실제) → runThreadsLiveOnce(실제) → rpcClientOf(PGlite). HTTP만 모의.
 * live gate: migration의 distribution_live_gate는 false다. 이 테스트 DB 안에서만 supa_owner로 true/false를 바꿔 끼운다
 *   (운영 migration·소스에는 gate를 여는 코드가 없다).
 * 실제 Threads/Meta·Supabase 호출 없음(globalThis.fetch 0회). 토큰·키·비밀값은 실행마다 만든 임시 값.
 * PGlite는 단일 연결이고 하네스가 트랜잭션을 직렬화한다 — 동시 호출 시험은 다중 connection 잠금(skip locked) 증명이 아니다.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { ActorResult } from "@/server/distribution/actor-core";
import { decideApproval } from "@/server/distribution/approval-service";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { saveNewConnection } from "@/server/distribution/connections/service";
import { appendDraftRevision, createChannelDraft, createContent } from "@/server/distribution/content-service";
import { handleThreadsRun, THREADS_RUNNER_ENV, THREADS_RUNNER_LIMITS, type ThreadsRunnerDeps } from "@/server/distribution/live/threads-runner";
import { composeThreadsWorkerDeps } from "@/server/distribution/live/threads-runtime";
import { getContentDetail } from "@/server/distribution/read";
import type { ThreadsHttpDeps } from "@/server/distribution/threads/types";
import type { RpcClient } from "@/server/distribution/write-runner";
import { openDb, readSourceOf, rpcClientOf, type Db } from "./pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ACC = "17841400000000002";
const TOKEN = `THrun_${randomBytes(16).toString("hex")}`;
const KEY = `v1:${randomBytes(32).toString("base64")}`;
const SECRET = randomBytes(24).toString("hex");
const ENV = { [THREADS_RUNNER_ENV.enabled]: "1", [THREADS_RUNNER_ENV.secret]: SECRET };
const URL_ = "https://vibe.example.test/api/distribution/live/threads/run";
const CLAIM = "distribution_claim_threads_live_job";
const keyring = (): KeyringResult => parseKeyring(KEY);
const REV_CHECKS = { check_matches_content: "on", check_facts_checked: "on", check_links_checked: "on", check_media_rights_checked: "on" };
const fetchSpy = vi.spyOn(globalThis, "fetch");

let db: Db;
let rpc: RpcClient;
let connId = "";
let seqNo = 0;
const as = async (): Promise<ActorResult> => ({ ok: true, actorId: ADMIN });
const deps = () => ({ resolveActor: as, getClient: () => rpc });
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });

async function owner<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec("set role supa_owner");
  try {
    return (await db.query(sql, params)).rows as T[];
  } finally {
    await db.exec("reset role");
  }
}
const setGate = (open: boolean) =>
  owner(`create or replace function public.distribution_live_gate(p_draft_revision_id uuid) returns boolean language sql stable set search_path = '' as $$ select ${open} $$`);
const jobRow = async (id: string) => (await owner("select * from public.distribution_jobs where id = $1", [id]))[0] as Record<string, unknown>;
const attemptCount = async () => Number((await owner<{ n: string }>("select count(*)::text as n from public.distribution_job_attempts"))[0]?.n);

/** 대상 연결을 가진 승인된 Threads 리비전 + live 작업(생성 시점에만 gate가 열려 있어야 한다) */
async function liveJob(title: string): Promise<string> {
  const c = await createContent(deps(), form({ title, body: `${title} 원문` }));
  if (c.status !== "ok") throw new Error("content");
  const d = await getContentDetail(readSourceOf(db, ADMIN), c.data.contentId);
  if (d.status !== "ok" || !d.data?.current) throw new Error("detail");
  const v = d.data.current;
  await decideApproval(deps(), form({ subjectType: "content_version", subjectId: v.id, decision: "approved", expectedSubjectHash: v.contentHash, check_facts_checked: "on", check_sources_checked: "on", check_public_ok: "on" }));
  const dr = await createChannelDraft(deps(), form({ contentId: c.data.contentId, channel: "threads" }));
  if (dr.status !== "ok") throw new Error("draft");
  const rev = await appendDraftRevision(deps(), form({ draftId: dr.data.draftId, expectedRevisionNo: "0", expectedContentVersionId: v.id, body: `${title} 스레드 본문`, preserveTargetConnectionId: connId, preserveTargetAccountId: ACC }));
  if (rev.status !== "ok") throw new Error(`rev ${JSON.stringify(rev)}`);
  const a = await decideApproval(deps(), form({ subjectType: "draft_revision", subjectId: rev.data.revisionId, decision: "approved", expectedSubjectHash: rev.data.revisionHash, ...REV_CHECKS }));
  if (a.status !== "ok") throw new Error("approve");
  const j = await rpc.rpc("distribution_create_job", { p_actor_id: ADMIN, p_draft_revision_id: rev.data.revisionId, p_mode: "live" });
  if (j.error || typeof j.data !== "string") throw new Error(`job ${JSON.stringify(j.error)}`);
  return j.data;
}

type Op = "create" | "status" | "publish" | "permalink";
/** 모의 Threads HTTP. 실제 주소는 client.ts가 만든다 — 여기서는 경로로 단계만 구분한다. */
function provider(opts: { publish?: "ok" | "hang" } = {}) {
  const ops: Op[] = [];
  const fetch: ThreadsHttpDeps["fetch"] = async (url, init) => {
    seqNo += 1;
    const op: Op = url.includes("/threads_publish") ? "publish" : url.endsWith("/threads") ? "create" : url.includes("fields=permalink") ? "permalink" : "status";
    ops.push(op);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (op === "create") return json(200, { id: `1800000000${String(seqNo).padStart(7, "0")}` });
    if (op === "status") return json(200, { status: "FINISHED" });
    if (op === "publish") {
      if (opts.publish === "hang") return new Promise<Response>((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
      return json(200, { id: `1810000000${String(seqNo).padStart(7, "0")}` });
    }
    return json(200, { permalink: `https://www.threads.net/@vibe/post/P${seqNo}` });
  };
  return { fetch, ops, hang: opts.publish === "hang" };
}

const HANG_TIMEOUT_MS = 50;
const composedTimeouts: (number | undefined)[] = [];
/** 실제 runner 조립. RPC 호출을 함수 이름별로 센다(선점 RPC 횟수 = 호출당 claim 시도 수). */
function runner(p: ReturnType<typeof provider>) {
  const rpcCalls: string[] = [];
  let builds = 0;
  const counted: RpcClient = {
    rpc: (fn, params) => {
      rpcCalls.push(fn);
      return rpc.rpc(fn, params);
    },
  };
  const d: ThreadsRunnerDeps = {
    buildWorkerDeps: () => {
      builds += 1;
      const w = composeThreadsWorkerDeps({ getClient: () => counted, getKeyring: keyring, fetch: p.fetch });
      composedTimeouts.push(w.http?.timeoutMs);
      // 응답 없음 시험만 제한 시간을 짧게(실제 조립 값은 위에 기록해 시험에서 5초 단언) — 흐름은 그대로, 5초 실제 대기만 없앰
      return p.hang && w.http ? { ...w, http: { ...w.http, timeoutMs: HANG_TIMEOUT_MS } } : w;
    },
  };
  return { deps: d, rpcCalls, builds: () => builds };
}
const post = (auth = `Bearer ${SECRET}`) => new Request(URL_, { method: "POST", headers: { authorization: auth } });
const call = async (r: ReturnType<typeof runner>, env: Record<string, string | undefined> = ENV) => {
  const res = await handleThreadsRun(post(), env, r.deps);
  const text = await res.text();
  for (const x of [TOKEN, KEY, SECRET, ACC, "threads.net", "sqlstate"]) expect(text).not.toContain(x);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return { http: res.status, body: JSON.parse(text) as Record<string, unknown> };
};

describe.skipIf(!PROJECT)("PGlite 왕복: Threads live 수동 실행 진입점", () => {
  beforeAll(async () => {
    const opened = await openDb(PROJECT as string, [ADMIN], [], [ADMIN]);
    db = opened.db;
    rpc = rpcClientOf(db, new Set(["distribution_read_channel_credential", "distribution_list_channel_connections"]));
    expect(opened.applied).toContain("20261118000000_distribution_threads_live_worker.sql");
    expect(opened.applied).toContain("20261118010000_distribution_threads_live_publish_request.sql");
    const gate = await owner<{ open: boolean }>("select public.distribution_live_gate(null) as open");
    expect(gate).toEqual([{ open: false }]); // 저장소 migration 기본값: 닫힘
    const c = await saveNewConnection(
      { resolveActor: as, getClient: () => rpc, getKeyring: keyring },
      { channel: "threads", providerAccountId: ACC, accountLabel: "실행기", scopes: ["threads_basic", "threads_content_publish"], expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), token: TOKEN },
    );
    if (c.status !== "ok") throw new Error(`connect ${JSON.stringify(c)}`);
    connId = c.data.id;
  }, 120_000);
  afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

  it("DB live gate 닫힘(migration 기본): 적격 작업 2건 → 200 idle, 둘 다 live_gate_closed hold, 선점 RPC 1회, 공급자 fetch 0·publish 0", async () => {
    await setGate(true);
    const a = await liveJob("게이트닫힘A");
    const b = await liveJob("게이트닫힘B");
    await setGate(false);
    const before = await attemptCount();
    const p = provider();
    const r = runner(p);
    expect(await call(r)).toEqual({ http: 200, body: { status: "idle" } });
    expect(r.rpcCalls).toEqual([CLAIM]);
    expect(p.ops).toEqual([]);
    for (const id of [a, b]) {
      const j = await jobRow(id);
      expect([j.status, j.hold_reason, j.attempts, j.lease_owner]).toEqual(["scheduled", "live_gate_closed", 0, null]);
    }
    expect(await attemptCount()).toBe(before);
  });

  it("앱 측 꺼짐(enabled≠1): 적격 작업이 있어도 404, 조립·RPC·fetch 0, 작업 그대로", async () => {
    await setGate(true);
    const id = await liveJob("앱꺼짐");
    const p = provider();
    const r = runner(p);
    expect(await call(r, { ...ENV, [THREADS_RUNNER_ENV.enabled]: "0" })).toEqual({ http: 404, body: { status: "not_found" } });
    expect(await call(r, {})).toEqual({ http: 404, body: { status: "not_found" } });
    const bad = await handleThreadsRun(post("Bearer wrong"), ENV, r.deps);
    expect(bad.status).toBe(401);
    expect([r.builds(), r.rpcCalls.length, p.ops.length]).toEqual([0, 0, 0]);
    const j = await jobRow(id);
    expect([j.status, j.hold_reason, j.attempts]).toEqual(["scheduled", null, 0]);
  });

  it("호출당 최대 1건: 적격 2건이면 첫 호출은 오래된 1건만 게시, 다른 건은 attempts 0 그대로 → 둘째 호출이 나머지 → 셋째 idle", async () => {
    // 앞 시험의 '앱꺼짐' 작업 + 새 작업 = 적격 2건(gate 열림)
    const older = (await owner<{ id: string }>("select id from public.distribution_jobs where status = 'scheduled' and hold_reason is null and mode = 'live' and channel = 'threads'"))
      .map((x) => x.id);
    expect(older).toHaveLength(1);
    const newer = await liveJob("한건씩");
    const before = await attemptCount();

    const p1 = provider();
    const r1 = runner(p1);
    const first = await call(r1);
    expect(first).toEqual({ http: 200, body: { status: "published", jobId: older[0] } });
    expect(r1.rpcCalls.filter((f) => f === CLAIM)).toHaveLength(1);
    expect(p1.ops).toEqual(["create", "status", "publish", "permalink"]);
    expect(await attemptCount()).toBe(before + 1);
    const untouched = await jobRow(newer);
    expect([untouched.status, untouched.attempts, untouched.lease_owner]).toEqual(["scheduled", 0, null]);
    const done = await jobRow(older[0] as string);
    expect([done.status, done.phase, done.lease_owner]).toEqual(["published", "done", null]);
    expect(String(done.external_id)).toMatch(/^181/);
    const attempt = (await owner<{ worker_ref: string }>("select worker_ref from public.distribution_job_attempts where job_id = $1", [older[0]]))[0];
    expect(attempt?.worker_ref).toMatch(/^threads-live-run-[0-9a-f]{16}$/);

    const p2 = provider();
    const second = await call(runner(p2));
    expect(second).toEqual({ http: 200, body: { status: "published", jobId: newer } });
    expect(p2.ops).toEqual(["create", "status", "publish", "permalink"]);
    expect(await attemptCount()).toBe(before + 2);

    const p3 = provider();
    const r3 = runner(p3);
    expect(await call(r3)).toEqual({ http: 200, body: { status: "idle" } });
    expect([r3.rpcCalls, p3.ops]).toEqual([[CLAIM], []]);
  });

  it("동시 호출 2회 + 적격 1건(단일 연결 직렬화 범위): 게시 1회·idle 1회, publish 요청 합계 1", async () => {
    const id = await liveJob("동시호출");
    const pa = provider();
    const pb = provider();
    const [a, b] = await Promise.all([call(runner(pa)), call(runner(pb))]);
    const statuses = [a.body.status, b.body.status].sort();
    expect(statuses).toEqual(["idle", "published"]);
    expect([a, b].find((x) => x.body.status === "published")?.body.jobId).toBe(id);
    expect([...pa.ops, ...pb.ops].filter((o) => o === "publish")).toHaveLength(1);
    const attempts = await owner<{ n: string }>("select count(*)::text as n from public.distribution_job_attempts where job_id = $1", [id]);
    expect(attempts[0]?.n).toBe("1");
  });

  it("애매한 publish(응답 없음 → 제한 시간, 실제 조립 값 5초): 503 unknown, 다시 보내지 않음 — 다음 호출 idle·publish 누계 1", async () => {
    const id = await liveJob("응답유실");
    const p = provider({ publish: "hang" });
    composedTimeouts.length = 0;
    const out = await call(runner(p));
    expect(composedTimeouts).toEqual([THREADS_RUNNER_LIMITS.providerTimeoutMs]);
    expect(THREADS_RUNNER_LIMITS.providerTimeoutMs).toBe(5_000);
    expect(out).toEqual({ http: 503, body: { status: "unknown", jobId: id, code: "THREADS_PUBLISH_TIMEOUT" } });
    expect(p.ops).toEqual(["create", "status", "publish"]);
    const j = await jobRow(id);
    expect([j.status, j.phase, j.external_id]).toEqual(["unknown", "publish_requested", null]);
    const again = provider();
    const r = runner(again);
    expect(await call(r)).toEqual({ http: 200, body: { status: "idle" } });
    expect([r.rpcCalls, again.ops]).toEqual([[CLAIM], []]);
    expect((await jobRow(id)).status).toBe("unknown");
  }, 30_000);

  it("RPC 원문·토큰은 DB 이벤트 요약에도 남지 않는다", async () => {
    const events = await owner<{ summary: string | null }>("select summary from public.distribution_job_events");
    const s = JSON.stringify(events);
    for (const x of [TOKEN, KEY, SECRET]) expect(s).not.toContain(x);
  });
});
