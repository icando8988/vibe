/**
 * LIVE-WORKER-029 — Threads 텍스트 live 워커 → 실제 migration 함수 왕복(PGlite 대역).
 * `PGLITE_PROJECT`가 있을 때만 실행(평소 npm test에서는 건너뜀 — 통과로 세지 않음).
 * 실행: PGLITE_PROJECT=<dir> npx vitest run tests/distribution-server/threads-live-worker.pglite.test.ts
 * live gate: migration의 distribution_live_gate는 false다. 이 테스트 DB 안에서만 supa_owner로 true/false를 바꿔 끼운다
 *   (운영 migration·소스에는 gate를 여는 코드가 없다).
 * 실제 Threads/Meta·Supabase 호출 없음(모의 ThreadsHttpDeps, globalThis.fetch 0회). 토큰·키는 실행마다 만든 임시 값.
 * PGlite는 단일 연결 — 다중 connection 경합 증명이 아니다.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActorResult } from "@/server/distribution/actor-core";
import { decideApproval, revokeApproval } from "@/server/distribution/approval-service";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { revokeConnection, saveNewConnection } from "@/server/distribution/connections/service";
import { appendDraftRevision, createChannelDraft, createContent } from "@/server/distribution/content-service";
import { runThreadsLiveOnce, type ThreadsLiveWorkerDeps } from "@/server/distribution/live/threads-worker";
import { getContentDetail } from "@/server/distribution/read";
import type { ThreadsHttpDeps } from "@/server/distribution/threads/types";
import type { RpcClient } from "@/server/distribution/write-runner";
import { openDb, readSourceOf, rpcClientOf, type Db } from "./pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ACC = "17841400000000001";
const TOKEN = `THlive_${randomBytes(16).toString("hex")}`;
const KEY = `v1:${randomBytes(32).toString("base64")}`;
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
const attemptRow = async (id: string) => (await owner("select * from public.distribution_job_attempts where job_id = $1 order by attempt_no desc limit 1", [id]))[0] as Record<string, unknown>;

/** 대상 연결을 가진 승인된 Threads 리비전 + live 작업 */
async function liveJob(title: string): Promise<{ jobId: string; approvalId: string }> {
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
  const row = await jobRow(j.data);
  return { jobId: j.data, approvalId: row.approval_id as string };
}

type Op = "create" | "status" | "publish" | "permalink";
function http(ids: { container: string; post: string }, opts: { publish?: "ok" | "hang"; onStatus?: () => Promise<void> } = {}) {
  const ops: Op[] = [];
  const deps: ThreadsHttpDeps = {
    timeoutMs: 30,
    fetch: async (url: string, init: RequestInit) => {
      const op: Op = url.includes("/threads_publish") ? "publish" : url.endsWith("/threads") ? "create" : url.includes("fields=permalink") ? "permalink" : "status";
      ops.push(op);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (op === "create") return json(200, { id: ids.container });
      if (op === "status") {
        await opts.onStatus?.();
        return json(200, { status: "FINISHED" });
      }
      if (op === "publish") {
        if (opts.publish === "hang") return new Promise<Response>((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
        return json(200, { id: ids.post });
      }
      return json(200, { permalink: `https://www.threads.net/@vibe/post/P${ids.post}` });
    },
  };
  return { deps, ops };
}
const ids = () => {
  seqNo += 1;
  return { container: `1800000000000${String(seqNo).padStart(4, "0")}`, post: `1810000000000${String(seqNo).padStart(4, "0")}` };
};
const worker = (h: ThreadsHttpDeps, over: Partial<ThreadsLiveWorkerDeps> = {}): ThreadsLiveWorkerDeps => ({
  liveEnabled: true,
  getClient: () => rpc,
  getKeyring: keyring,
  http: h,
  workerId: () => "threads-live-pglite",
  leaseSeconds: 60,
  sleep: async () => undefined,
  maxPolls: 2,
  ...over,
});

describe.skipIf(!PROJECT)("PGlite 왕복: Threads 텍스트 live 워커", () => {
  beforeAll(async () => {
    const opened = await openDb(PROJECT as string, [ADMIN], [], [ADMIN]);
    db = opened.db;
    rpc = rpcClientOf(db, new Set(["distribution_read_channel_credential", "distribution_list_channel_connections"]));
    expect(opened.applied).toContain("20261118000000_distribution_threads_live_worker.sql");
    const c = await saveNewConnection(
      { resolveActor: as, getClient: () => rpc, getKeyring: keyring },
      { channel: "threads", providerAccountId: ACC, accountLabel: "테스트", scopes: ["threads_basic", "threads_content_publish"], expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), token: TOKEN },
    );
    if (c.status !== "ok") throw new Error(`connect ${JSON.stringify(c)}`);
    connId = c.data.id;
  }, 120_000);
  afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

  it("기본 gate(false): live 작업 생성 거부", async () => {
    await expect(liveJob("게이트닫힘")).rejects.toThrow(/LIVE_GATE_CLOSED/);
  });

  it("선점 시 gate가 닫혀 있으면 live_gate_closed hold, 외부 호출 0", async () => {
    await setGate(true);
    const { jobId } = await liveJob("선점보류");
    await setGate(false);
    const h = http(ids());
    expect(await runThreadsLiveOnce(worker(h.deps))).toEqual({ status: "idle" });
    const j = await jobRow(jobId);
    expect([j.status, j.hold_reason, j.attempts]).toEqual(["scheduled", "live_gate_closed", 0]);
    expect(h.ops).toEqual([]);
  });

  it("행복 경로: 컨테이너 ID 선기록 → publish 1회 → accepted 증거·외부 ID·permalink", async () => {
    await setGate(true);
    const { jobId } = await liveJob("행복경로");
    const id = ids();
    let containerCommittedBeforeStatus: unknown = null;
    const h = http(id, {
      onStatus: async () => {
        containerCommittedBeforeStatus = (await attemptRow(jobId)).provider_container_id;
      },
    });
    const out = await runThreadsLiveOnce(worker(h.deps));
    expect(out).toMatchObject({ status: "published", jobId, postId: id.post, urlConfirmed: true });
    expect(containerCommittedBeforeStatus).toBe(id.container);
    expect(h.ops).toEqual(["create", "status", "publish", "permalink"]);
    const j = await jobRow(jobId);
    expect([j.status, j.phase, j.external_id, j.lease_owner]).toEqual(["published", "done", id.post, null]);
    expect(j.external_url).toBe(`https://www.threads.net/@vibe/post/P${id.post}`);
    const a = await attemptRow(jobId);
    expect([a.outcome, a.provider_container_id, a.container_status, a.publish_requested_at !== null]).toEqual(["published", id.container, "FINISHED", true]);
    const ev = await owner("select source, status, external_post_id, external_account_id, attempt_no from public.distribution_publication_evidence where job_id = $1", [jobId]);
    expect(ev).toEqual([{ source: "provider_response", status: "accepted", external_post_id: id.post, external_account_id: ACC, attempt_no: 1 }]);
    const events = await owner<{ summary: string | null }>("select summary from public.distribution_job_events where job_id = $1", [jobId]);
    expect(JSON.stringify(events)).not.toContain(TOKEN);
  });

  it("컨테이너 생성 뒤 승인 철회 → publish 직전 재검사에서 중단, publish 요청 기록·호출 0", async () => {
    await setGate(true);
    const { jobId, approvalId } = await liveJob("중간철회");
    const h = http(ids(), {
      onStatus: async () => {
        const r = await revokeApproval(deps(), form({ approvalId, reason: "게시 직전 철회" }));
        if (r.status !== "ok") throw new Error("revoke");
      },
    });
    const out = await runThreadsLiveOnce(worker(h.deps));
    expect(out).toMatchObject({ status: "failed", code: "LIVE_PRECHECK_APPROVAL_REVOKED", stage: "pre_publish" });
    expect(h.ops).toEqual(["create", "status"]);
    const j = await jobRow(jobId);
    expect([j.status, j.retry_policy]).toEqual(["failed", "operator_only"]);
    const a = await attemptRow(jobId);
    expect([a.outcome, a.publish_requested_at]).toEqual(["failed", null]);
  });

  it("publish 응답 유실 → unknown(publish_requested 단계), 재전송 0", async () => {
    await setGate(true);
    const { jobId } = await liveJob("응답유실");
    const h = http(ids(), { publish: "hang" });
    const out = await runThreadsLiveOnce(worker(h.deps));
    expect(out).toMatchObject({ status: "unknown", jobId, code: "THREADS_PUBLISH_TIMEOUT" });
    expect(h.ops.filter((o) => o === "publish")).toHaveLength(1);
    const j = await jobRow(jobId);
    expect([j.status, j.phase, j.external_id]).toEqual(["unknown", "publish_requested", null]);
    expect((j.last_error as { code: string }).code).toBe("UNKNOWN_OUTCOME");
    expect((await attemptRow(jobId)).outcome).toBe("unknown");
    // 다음 실행이 같은 작업을 다시 잡지 않는다(unknown은 선점 대상 아님)
    expect(await runThreadsLiveOnce(worker(http(ids()).deps))).toEqual({ status: "idle" });
  });

  it("대상 연결 철회 → 선점 시 reauth_required hold, 외부 호출 0", async () => {
    await setGate(true);
    const { jobId } = await liveJob("연결철회");
    const r = await revokeConnection({ resolveActor: as, getClient: () => rpc }, { connectionId: connId, expectedVersion: 1, reason: "철회 시험" });
    expect(r.status).toBe("ok");
    const h = http(ids());
    expect(await runThreadsLiveOnce(worker(h.deps))).toEqual({ status: "idle" });
    const j = await jobRow(jobId);
    expect([j.status, j.hold_reason]).toEqual(["scheduled", "reauth_required"]);
    expect(h.ops).toEqual([]);
  });

  it("service_role 외 역할은 새 RPC를 실행할 수 없다", async () => {
    const rows = await owner<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(
      `select p.proname as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as svc
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('distribution_claim_threads_live_job', 'distribution_live_execution_context', 'distribution_live_connection_problem')
        order by 1`,
    );
    expect(rows).toEqual([
      { fn: "distribution_claim_threads_live_job", anon: false, auth: false, svc: true },
      { fn: "distribution_live_connection_problem", anon: false, auth: false, svc: false },
      { fn: "distribution_live_execution_context", anon: false, auth: false, svc: true },
    ]);
  });
});
