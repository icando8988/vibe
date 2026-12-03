/**
 * QA-THREADS-LIVE-120 — LIVE-WORKER-029 독립 검증(CC-TESTER-01). 실제 migration 함수 왕복(PGlite 대역).
 * `PGLITE_PROJECT`가 있을 때만 실행(평소 npm test에서는 건너뜀).
 * 다루는 것: 모드·채널 격리, RPC 인자·lease 검사, context 응답에 비밀값 없음, permalink 실패 이슈, 취소 경계(전·후),
 *   lease 재개(T6, 같은 컨테이너), publish_requested 기록 후 응답 유실 → 회수 unknown, 게시 후 결과 반영 유실 → late evidence,
 *   연결 만료·소유자 권한 상실, publish 직전 재검사와 최종 승인 사이 철회·연결 철회(F1 회귀 — 원래 it.fails, Backend 수정 후 통과).
 * F1 수정(Backend, 20261118010000): 워커는 publish_requested를 advance_phase로 직접 기록하지 않고
 *   distribution_request_live_publish(한 트랜잭션: 잠금 → 최종 재검사 → publish_requested)로 기록한다. 아래 가로채기 대상도 그 RPC다.
 * 실제 Threads/Meta·Supabase 호출 없음(모의 ThreadsHttpDeps, globalThis.fetch 0회). 토큰·키는 실행마다 만든 임시 값.
 * PGlite는 단일 연결이다. 여기의 "사이에 끼우기"는 RPC 사이에 순서대로 넣은 것이며, 실제 DB 동시 경합 증명이 아니다.
 * 시험 DB 안에서만 supa_owner로 gate·lease 만료·연결 만료를 바꿔 끼운다. 소스·migration은 바꾸지 않는다.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActorResult } from "@/server/distribution/actor-core";
import { decideApproval, revokeApproval } from "@/server/distribution/approval-service";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { saveNewConnection } from "@/server/distribution/connections/service";
import { appendDraftRevision, createChannelDraft, createContent } from "@/server/distribution/content-service";
import { runThreadsLiveOnce, type ThreadsLiveWorkerDeps } from "@/server/distribution/live/threads-worker";
import { getContentDetail } from "@/server/distribution/read";
import type { ThreadsHttpDeps } from "@/server/distribution/threads/types";
import type { RpcClient } from "@/server/distribution/write-runner";
import { openDb, readSourceOf, rpcClientOf, type Db } from "./pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ACC = "17841400000000002";
const TOKEN = `THqa120_${randomBytes(16).toString("hex")}`;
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
const evidence = (id: string) =>
  owner("select source, status, external_post_id, external_url, attempt_no, issues from public.distribution_publication_evidence where job_id = $1 order by created_at", [id]);
/** 시험 DB 안에서만: lease를 이미 만료된 것으로 만든다(실제 시간 경과 대역). */
const expireLease = async (id: string) => {
  await db.exec("set role supa_owner");
  try {
    await db.exec("begin");
    await db.query("select public.distribution_set_event_context('system', null, 'qa_lease_expired', 'QA-120 시험 DB 시간 경과 대역')");
    await db.query("update public.distribution_jobs set lease_expires_at = now() - interval '1 second' where id = $1", [id]);
    await db.exec("commit");
  } catch (e) {
    await db.exec("rollback");
    throw e;
  } finally {
    await db.exec("reset role");
  }
};
const cancelJob = async (id: string) => {
  const r = await rpc.rpc("distribution_cancel_job", { p_actor_id: ADMIN, p_job_id: id, p_expected_version: (await jobRow(id)).version as number, p_reason: "QA 취소" });
  if (r.error) throw new Error(`cancel ${JSON.stringify(r.error)}`);
  return r.data;
};

async function liveJob(title: string, mode: "live" | "dry_run" = "live"): Promise<{ jobId: string; approvalId: string }> {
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
  const j = await rpc.rpc("distribution_create_job", { p_actor_id: ADMIN, p_draft_revision_id: rev.data.revisionId, p_mode: mode });
  if (j.error || typeof j.data !== "string") throw new Error(`job ${JSON.stringify(j.error)}`);
  return { jobId: j.data, approvalId: (await jobRow(j.data)).approval_id as string };
}

type Op = "create" | "status" | "publish" | "permalink";
type HttpOpts = { permalink?: "ok" | "fail"; onStatus?: () => Promise<void>; onPublish?: () => Promise<void> };
function http(ids: { container: string; post: string }, opts: HttpOpts = {}) {
  const ops: Op[] = [];
  const deps: ThreadsHttpDeps = {
    timeoutMs: 30,
    fetch: async (url: string) => {
      const op: Op = url.includes("/threads_publish") ? "publish" : url.endsWith("/threads") ? "create" : url.includes("fields=permalink") ? "permalink" : "status";
      ops.push(op);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (op === "create") return json(200, { id: ids.container });
      if (op === "status") {
        await opts.onStatus?.();
        return json(200, { status: "FINISHED" });
      }
      if (op === "publish") {
        await opts.onPublish?.();
        return json(200, { id: ids.post });
      }
      if (opts.permalink === "fail") return json(500, { error: { code: 2 } });
      return json(200, { permalink: `https://www.threads.net/@vibe/post/Q${ids.post}` });
    },
  };
  return { deps, ops };
}
const ids = () => {
  seqNo += 1;
  return { container: `1900000000000${String(seqNo).padStart(4, "0")}`, post: `1910000000000${String(seqNo).padStart(4, "0")}` };
};

/**
 * RPC 가로채기: 특정 호출 앞에 동작을 끼우거나, 호출을 "응답 유실"로 만든다.
 *   lost: "before" = 서버에 닿지 않음(커밋 없음), "after" = 커밋된 뒤 응답만 유실.
 */
type Hook = { match: (fn: string, p: Record<string, unknown>) => boolean; before?: () => Promise<void>; lost?: "before" | "after"; once?: boolean };
function hooked(hooks: Hook[]): { client: RpcClient; calls: string[]; errors: string[] } {
  const calls: string[] = [];
  const errors: string[] = [];
  const used = new Set<Hook>();
  const client: RpcClient = {
    async rpc(fn, params) {
      calls.push(fn === "distribution_advance_phase" ? `advance:${String(params.p_to_phase)}` : fn);
      const h = hooks.find((x) => x.match(fn, params) && !(x.once !== false && used.has(x)));
      if (h) {
        used.add(h);
        await h.before?.();
        if (h.lost === "before") throw new Error("socket hang up");
        if (h.lost === "after") {
          await rpc.rpc(fn, params);
          throw new Error("socket hang up");
        }
      }
      const r = await rpc.rpc(fn, params);
      if (r.error) errors.push(`${fn}:${(r.error as DbErr).code}:${String((r.error as DbErr).message).slice(0, 160)}`);
      return r;
    },
  };
  return { client, calls, errors };
}
/**
 * 하네스(rpcClientOf)는 비어 있지 않은 문자열 배열을 text[]로 보낸다. 실제 PostgREST는 인자 이름으로 jsonb에 맞추므로,
 * p_issues가 있는 결과 반영 RPC는 형을 명시해 service_role로 직접 호출한다(시험 대역 보정, 소스 변경 아님).
 */
const TYPES: Record<string, string> = {
  p_job_id: "uuid", p_attempt_id: "uuid", p_worker_id: "text", p_outcome: "text", p_error: "jsonb", p_retry_policy: "text",
  p_external_post_id: "text", p_external_url: "text", p_external_account_id: "text", p_issues: "jsonb", p_summary: "text",
  p_observed_at: "timestamptz", p_note: "text", p_attempt_no: "int",
};
const TYPED_FNS = new Set(["distribution_complete_attempt", "distribution_record_late_evidence"]);
const typedRpc: RpcClient = {
  async rpc(fn, params) {
    if (!TYPED_FNS.has(fn)) return rpc.rpc(fn, params);
    const keys = Object.keys(params);
    const values = keys.map((k) => (TYPES[k] === "jsonb" && params[k] != null ? JSON.stringify(params[k]) : (params[k] ?? null)));
    const args = keys.map((k, i) => `${k} => $${i + 1}::${TYPES[k] ?? "text"}`);
    await db.exec("begin; set local role service_role");
    try {
      const r = await db.query(`select public.${fn}(${args.join(", ")}) as r`, values);
      await db.exec("commit");
      return { data: (r.rows[0] as { r: unknown }).r, error: null };
    } catch (e) {
      await db.exec("rollback");
      const err = e as { code?: string; message?: string };
      return { data: null, error: { code: err.code, message: err.message } };
    }
  },
};
type DbErr = { code?: string; message?: string };
const isAdvance = (phase: string) => (fn: string, p: Record<string, unknown>) => fn === "distribution_advance_phase" && p.p_to_phase === phase;
const isComplete = (fn: string) => fn === "distribution_complete_attempt";
const isRequestPublish = (fn: string) => fn === "distribution_request_live_publish";

const worker = (h: ThreadsHttpDeps, over: Partial<ThreadsLiveWorkerDeps> = {}): ThreadsLiveWorkerDeps => ({
  liveEnabled: true,
  getClient: () => rpc,
  getKeyring: keyring,
  http: h,
  workerId: () => "qa120-worker-a",
  leaseSeconds: 60,
  sleep: async () => undefined,
  maxPolls: 2,
  ...over,
});

describe.skipIf(!PROJECT)("QA-120 PGlite 왕복: Threads live 워커 경계", () => {
  beforeAll(async () => {
    const opened = await openDb(PROJECT as string, [ADMIN], [], [ADMIN]);
    db = opened.db;
    rpc = rpcClientOf(db, new Set(["distribution_read_channel_credential", "distribution_list_channel_connections", "distribution_recover_expired_leases"]));
    expect(opened.applied).toContain("20261118000000_distribution_threads_live_worker.sql");
    const c = await saveNewConnection(
      { resolveActor: as, getClient: () => rpc, getKeyring: keyring },
      { channel: "threads", providerAccountId: ACC, accountLabel: "QA", scopes: ["threads_basic", "threads_content_publish"], expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), token: TOKEN },
    );
    if (c.status !== "ok") throw new Error(`connect ${JSON.stringify(c)}`);
    connId = c.data.id;
    await setGate(true);
  }, 120_000);
  afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

  describe("RPC 계약", () => {
    it("live 선점 RPC는 dry_run 작업을 잡지 않는다(모드 격리)", async () => {
      const { jobId } = await liveJob("드라이런격리", "dry_run");
      const r = await rpc.rpc("distribution_claim_threads_live_job", { p_worker_id: "qa120-probe", p_lease_seconds: 60 });
      expect(r).toEqual({ data: { claimed: false }, error: null });
      const j = await jobRow(jobId);
      expect([j.mode, j.status, j.attempts]).toEqual(["dry_run", "scheduled", 0]);
      await cancelJob(jobId);
    });

    it("선점 인자 검사: lease 30초 미만·900초 초과·잘못된 worker id 거부", async () => {
      for (const p of [
        { p_worker_id: "qa120-probe", p_lease_seconds: 29 },
        { p_worker_id: "qa120-probe", p_lease_seconds: 901 },
        { p_worker_id: "-bad id", p_lease_seconds: 60 },
      ]) {
        const r = await rpc.rpc("distribution_claim_threads_live_job", p);
        expect((r.error as DbErr | null)?.code).toBe("22023");
      }
    });

    it("이미 lease가 있는 작업은 다른 worker가 다시 잡지 못하고, context는 lease 보유자·현재 attempt만 허용", async () => {
      const { jobId } = await liveJob("선점중복");
      const a = await rpc.rpc("distribution_claim_threads_live_job", { p_worker_id: "qa120-x", p_lease_seconds: 60 });
      const claim = a.data as { claimed: boolean; job_id: string; attempt_id: string };
      expect([claim.claimed, claim.job_id]).toEqual([true, jobId]);
      expect((await rpc.rpc("distribution_claim_threads_live_job", { p_worker_id: "qa120-y", p_lease_seconds: 60 })).data).toEqual({ claimed: false });

      const other = await rpc.rpc("distribution_live_execution_context", { p_job_id: jobId, p_attempt_id: claim.attempt_id, p_worker_id: "qa120-y" });
      expect((other.error as DbErr | null)?.message).toMatch(/^LEASE_NOT_HELD/);
      const wrongAttempt = await rpc.rpc("distribution_live_execution_context", { p_job_id: jobId, p_attempt_id: "00000000-0000-4000-8000-0000000000ff", p_worker_id: "qa120-x" });
      expect((wrongAttempt.error as DbErr | null)?.code).toBe("23514");

      const ok = await rpc.rpc("distribution_live_execution_context", { p_job_id: jobId, p_attempt_id: claim.attempt_id, p_worker_id: "qa120-x" });
      const ctx = ok.data as Record<string, unknown>;
      expect(Object.keys(ctx).sort()).toEqual(
        ["attempt_no", "body", "connection_id", "container_status", "external_account_id", "ok", "owner_id", "phase_reached", "provider_container_id"].sort(),
      );
      expect(JSON.stringify(ctx)).not.toContain(TOKEN);
      expect(JSON.stringify(ctx)).not.toMatch(/ciphertext|nonce|auth_tag/);
      expect([ctx.ok, ctx.connection_id, ctx.owner_id, ctx.external_account_id, ctx.phase_reached]).toEqual([true, connId, ADMIN, ACC, "none"]);

      // context는 상태를 바꾸지 않는다
      const before = await jobRow(jobId);
      await rpc.rpc("distribution_live_execution_context", { p_job_id: jobId, p_attempt_id: claim.attempt_id, p_worker_id: "qa120-x" });
      expect((await jobRow(jobId)).version).toBe(before.version);

      const closed = await rpc.rpc("distribution_complete_attempt", {
        p_job_id: jobId, p_attempt_id: claim.attempt_id, p_worker_id: "qa120-x", p_outcome: "failed",
        p_error: { code: "QA_CLEANUP", retryable: false, autoRetry: false }, p_retry_policy: "never",
      });
      expect(closed.data).toBe("failed");
    });
  });

  describe("게시 결과", () => {
    it("permalink 조회 실패: 게시 확인 + URL 없음 + permalink_unconfirmed 이슈가 accepted 증거·작업에 남는다", async () => {
      // 하네스 그대로면 complete·late evidence가 42883(형 불일치)로 실패한다 → 형 명시 호출로 실제 함수 계약을 확인한다.
      const plain = hooked([]);
      const probe = await liveJob("퍼머링크실패-하네스");
      const outPlain = await runThreadsLiveOnce(worker(http(ids(), { permalink: "fail" }).deps, { getClient: () => plain.client }));
      expect(outPlain).toMatchObject({ status: "uncertain", jobId: probe.jobId, lateEvidence: "failed" });
      expect(plain.errors.map((e) => e.split(":").slice(0, 2).join(":"))).toEqual(["distribution_complete_attempt:42883", "distribution_record_late_evidence:42883"]);
      await expireLease(probe.jobId);
      expect((await rpc.rpc("distribution_recover_expired_leases", { p_limit: 20 })).data).toEqual([{ recovered_job_id: probe.jobId, recovered_status: "unknown" }]);

      const { jobId } = await liveJob("퍼머링크실패");
      const id = ids();
      const h = http(id, { permalink: "fail" });
      const out = await runThreadsLiveOnce(worker(h.deps, { getClient: () => typedRpc }));
      expect(out).toEqual({ status: "published", jobId, postId: id.post, permalink: null, urlConfirmed: false });
      expect(h.ops).toEqual(["create", "status", "publish", "permalink"]);
      const j = await jobRow(jobId);
      expect([j.status, j.external_id, j.external_url, j.has_issues, j.issues]).toEqual(["published", id.post, null, true, ["permalink_unconfirmed"]]);
      expect(await evidence(jobId)).toEqual([
        { source: "provider_response", status: "accepted", external_post_id: id.post, external_url: null, attempt_no: 1, issues: ["permalink_unconfirmed"] },
      ]);
    });

    it("게시 후 complete가 커밋됐지만 응답 유실: 재게시 없음, 작업은 published 유지, late evidence 부작용 관찰", async () => {
      const { jobId } = await liveJob("완료응답유실");
      const id = ids();
      const h = http(id);
      const k = hooked([{ match: isComplete, lost: "after" }]);
      const out = await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }));
      expect(out).toMatchObject({ status: "uncertain", jobId, stage: "complete", postId: id.post });
      expect(h.ops.filter((o) => o === "publish")).toHaveLength(1);
      const j = await jobRow(jobId);
      expect([j.status, j.external_id]).toEqual(["published", id.post]);
      const ev = await evidence(jobId);
      // 관찰값(보고서 기록용): late evidence가 기록됐다면 같은 작업의 pending_review 증거 + reconciliation_required가 붙는다.
      console.info("[QA120 관찰] complete 커밋 후 응답 유실:", JSON.stringify({ lateEvidence: (out as { lateEvidence: string }).lateEvidence, reconciliation_required: j.reconciliation_required, evidence: ev.map((e) => `${e.source}/${e.status}`) }));
      expect(ev[0]).toMatchObject({ source: "provider_response", status: "accepted", external_post_id: id.post });
    });

    it("게시 후 complete가 서버에 닿지 않음: late evidence(pending_review) 보존 → lease 만료 회수 시 unknown, 재게시 없음", async () => {
      const { jobId } = await liveJob("완료미도달");
      const id = ids();
      const h = http(id);
      const k = hooked([{ match: isComplete, lost: "before" }]);
      const out = await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }));
      expect(out).toEqual({ status: "uncertain", jobId, stage: "complete", postId: id.post, lateEvidence: "recorded" });
      expect(await evidence(jobId)).toMatchObject([{ source: "late_arrival", status: "pending_review", external_post_id: id.post, attempt_no: 1 }]);
      let j = await jobRow(jobId);
      expect([j.status, j.phase, j.reconciliation_required]).toEqual(["dispatching", "publish_requested", true]);

      await expireLease(jobId);
      const rec = await rpc.rpc("distribution_recover_expired_leases", { p_limit: 20 });
      expect(rec.data).toEqual([{ recovered_job_id: jobId, recovered_status: "unknown" }]);
      j = await jobRow(jobId);
      expect([j.status, (j.last_error as { code: string }).code]).toEqual(["unknown", "LEASE_EXPIRED_AFTER_PUBLISH_REQUEST"]);
      expect(await runThreadsLiveOnce(worker(http(ids()).deps))).toEqual({ status: "idle" });
      expect(h.ops.filter((o) => o === "publish")).toHaveLength(1);
    });
  });

  describe("취소 경계", () => {
    it("컨테이너 생성 뒤(상태 조회 중) 취소 요청 → publish 직전 재검사에서 cancelled, publish 0", async () => {
      const { jobId } = await liveJob("중간취소");
      const h = http(ids(), { onStatus: async () => void expect(await cancelJob(jobId)).toBe("cancel_requested") });
      expect(await runThreadsLiveOnce(worker(h.deps))).toEqual({ status: "cancelled", jobId, stage: "pre_publish" });
      expect(h.ops).toEqual(["create", "status"]);
      const a = await attemptRow(jobId);
      expect([a.outcome, a.publish_requested_at]).toEqual(["cancelled", null]);
      expect((await jobRow(jobId)).status).toBe("cancelled");
    });

    it("publish 직전 재검사 통과 뒤·최종 승인 전 취소 → 최종 승인 RPC가 거부(cancel_requested) → cancelled, publish 0", async () => {
      const { jobId } = await liveJob("기록직전취소");
      const h = http(ids());
      const k = hooked([{ match: isRequestPublish, before: async () => void (await cancelJob(jobId)) }]);
      expect(await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }))).toEqual({ status: "cancelled", jobId, stage: "publish_requested" });
      expect(h.ops).not.toContain("publish");
      expect((await jobRow(jobId)).status).toBe("cancelled");
    });

    it("publish_requested 기록 뒤 취소 → 취소는 존중되지 않고 게시 1회·published(계약대로)", async () => {
      const { jobId } = await liveJob("게시후취소");
      const id = ids();
      const h = http(id, { onPublish: async () => void expect(await cancelJob(jobId)).toBe("cancel_requested") });
      expect(await runThreadsLiveOnce(worker(h.deps))).toMatchObject({ status: "published", jobId, postId: id.post });
      const j = await jobRow(jobId);
      expect([j.status, j.cancel_requested_at !== null]).toEqual(["published", true]);
      expect(h.ops.filter((o) => o === "publish")).toHaveLength(1);
    });
  });

  describe("lease·응답 유실", () => {
    it("ready 기록 응답 유실 → interrupted, lease 만료 뒤 다른 worker가 같은 attempt·같은 컨테이너로 재개(T6), 생성·게시 각 1회", async () => {
      const { jobId } = await liveJob("리스재개");
      const id = ids();
      const h = http(id);
      const k = hooked([{ match: isAdvance("ready"), lost: "before" }]);
      expect(await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }))).toMatchObject({ status: "interrupted", jobId, stage: "container_status" });
      const a1 = await attemptRow(jobId);
      expect([a1.phase_reached, a1.provider_container_id]).toEqual(["container_created", id.container]);

      // lease가 살아 있으면 재개되지 않는다
      expect(await runThreadsLiveOnce(worker(h.deps, { workerId: () => "qa120-worker-b" }))).toEqual({ status: "idle" });
      // 만료된 뒤에도 회수 RPC는 컨테이너~ready 단계를 건드리지 않는다
      await expireLease(jobId);
      expect((await rpc.rpc("distribution_recover_expired_leases", { p_limit: 20 })).data).toEqual([]);

      const out = await runThreadsLiveOnce(worker(h.deps, { workerId: () => "qa120-worker-b" }));
      expect(out).toMatchObject({ status: "published", jobId, postId: id.post });
      expect(h.ops.filter((o) => o === "create")).toHaveLength(1);
      expect(h.ops.filter((o) => o === "publish")).toHaveLength(1);
      const a2 = await attemptRow(jobId);
      expect([a2.id, a2.attempt_no, a2.outcome, a2.provider_container_id, a2.worker_ref]).toEqual([a1.id, 1, "published", id.container, "qa120-worker-a"]);
      expect((await jobRow(jobId)).attempts).toBe(1);
    });

    it("재개 전 원래 worker의 늦은 기록·결과 반영은 거부된다(lease 소유자 변경)", async () => {
      const { jobId } = await liveJob("늦은워커");
      const id = ids();
      const h = http(id);
      const k = hooked([{ match: isAdvance("ready"), lost: "before" }]);
      await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }));
      const att = await attemptRow(jobId);
      await expireLease(jobId);
      // 다른 worker가 선점만 해 둔 상태(재개)
      const b = await rpc.rpc("distribution_claim_threads_live_job", { p_worker_id: "qa120-worker-b", p_lease_seconds: 60 });
      expect(b.data).toMatchObject({ claimed: true, job_id: jobId, resumed: true });
      const stale = { p_job_id: jobId, p_attempt_id: att.id, p_worker_id: "qa120-worker-a" };
      expect(((await rpc.rpc("distribution_advance_phase", { ...stale, p_to_phase: "ready", p_container_status: "FINISHED", p_lease_seconds: 60 })).error as DbErr | null)?.message).toMatch(/^LEASE_NOT_HELD/);
      expect(((await rpc.rpc("distribution_advance_phase", { ...stale, p_to_phase: "publish_requested", p_lease_seconds: 60 })).error as DbErr | null)?.message).toMatch(/^LEASE_NOT_HELD/);
      expect(((await rpc.rpc("distribution_complete_attempt", { ...stale, p_outcome: "failed", p_error: { code: "X", retryable: false, autoRetry: false }, p_retry_policy: "never" })).error as DbErr | null)?.message).toMatch(/^LEASE_NOT_HELD/);
      // 정리: b가 마무리
      const fin = await runThreadsLiveOnce(worker(h.deps, { workerId: () => "qa120-worker-b" }));
      // b는 이미 lease를 가졌으므로 새 선점이 없다 → 남은 대상 없음
      expect(fin).toEqual({ status: "idle" });
      const done = await rpc.rpc("distribution_complete_attempt", {
        p_job_id: jobId, p_attempt_id: att.id, p_worker_id: "qa120-worker-b", p_outcome: "failed",
        p_error: { code: "QA_CLEANUP", retryable: false, autoRetry: false }, p_retry_policy: "never",
      });
      expect(done.data).toBe("failed");
      expect(h.ops.filter((o) => o === "publish")).toHaveLength(0);
    });

    it("publish_requested 기록은 커밋됐지만 응답 유실 → publish 보내지 않음, 회수 시 unknown(게시 0건이어도 대사 필요)", async () => {
      const { jobId } = await liveJob("요청기록유실");
      const h = http(ids());
      const k = hooked([{ match: isRequestPublish, lost: "after" }]);
      expect(await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }))).toMatchObject({ status: "interrupted", jobId, stage: "publish_requested" });
      expect(h.ops).not.toContain("publish");
      await expireLease(jobId);
      expect((await rpc.rpc("distribution_recover_expired_leases", { p_limit: 20 })).data).toEqual([{ recovered_job_id: jobId, recovered_status: "unknown" }]);
      expect(await runThreadsLiveOnce(worker(http(ids()).deps))).toEqual({ status: "idle" });
    });
  });

  describe("연결·소유자 재검사", () => {
    it("상태 조회 중 credential 만료 → publish 직전 재검사에서 failed(operator_only), publish 0", async () => {
      const { jobId } = await liveJob("연결만료");
      const h = http(ids(), {
        onStatus: async () => void (await owner("update public.distribution_channel_connections set expires_at = now() - interval '1 second', row_version = row_version + 1 where id = $1", [connId])),
      });
      try {
        expect(await runThreadsLiveOnce(worker(h.deps))).toMatchObject({ status: "failed", jobId, code: "LIVE_PRECHECK_CREDENTIAL_EXPIRED", stage: "pre_publish" });
        expect(h.ops).toEqual(["create", "status"]);
      } finally {
        await owner("update public.distribution_channel_connections set expires_at = now() + interval '30 days', row_version = row_version + 1 where id = $1", [connId]);
      }
    });

    it("상태 조회 중 연결 소유자의 admin 역할 회수 → owner_not_admin으로 중단, publish 0", async () => {
      const { jobId } = await liveJob("소유자권한");
      const h = http(ids(), { onStatus: async () => void (await owner("delete from public.role_assignments where user_id = $1 and role = 'admin'", [ADMIN])) });
      try {
        expect(await runThreadsLiveOnce(worker(h.deps))).toMatchObject({ status: "failed", jobId, code: "LIVE_PRECHECK_OWNER_NOT_ADMIN", stage: "pre_publish" });
        expect(h.ops).toEqual(["create", "status"]);
      } finally {
        await owner("insert into public.role_assignments (user_id, role) values ($1, 'admin') on conflict do nothing", [ADMIN]);
      }
    });
  });

  describe("F1 회귀: 최종 재검사와 publish_requested 기록이 한 트랜잭션이다", () => {
    // 원래 공백: 취소만 같은 잠금 안에서 다시 보고 승인 철회·연결 철회·gate는 다시 보지 않았다(it.fails로 고정했던 시험).
    // 수정 후: distribution_request_live_publish가 잠금 뒤 전부 다시 보고, 문제가 있으면 publish_requested를 기록하지 않는다.
    it("publish 직전 재검사 통과 뒤·최종 승인 전 승인 철회 → publish를 보내지 않는다", async () => {
      const { jobId, approvalId } = await liveJob("틈새철회");
      const h = http(ids());
      const k = hooked([
        {
          match: isRequestPublish,
          before: async () => {
            const r = await revokeApproval(deps(), form({ approvalId, reason: "틈새 철회" }));
            if (r.status !== "ok") throw new Error("revoke");
          },
        },
      ]);
      const out = await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }));
      expect(out).toMatchObject({ status: "failed", jobId, code: "LIVE_PRECHECK_APPROVAL_REVOKED", stage: "publish_requested" });
      expect(h.ops).not.toContain("publish");
      const j = await jobRow(jobId);
      expect([j.status, j.retry_policy, j.phase]).toEqual(["failed", "operator_only", "ready"]);
      const a = await attemptRow(jobId);
      expect([a.outcome, a.publish_requested_at]).toEqual(["failed", null]);
    });

    it("최종 승인 전 대상 연결 철회 → publish를 보내지 않는다", async () => {
      const { jobId } = await liveJob("틈새연결철회");
      const h = http(ids());
      const k = hooked([
        {
          match: isRequestPublish,
          before: async () =>
            void (await owner(
              "update public.distribution_channel_connections set status = 'reauth_required', reauth_reason = 'manual', row_version = row_version + 1 where id = $1",
              [connId],
            )),
        },
      ]);
      try {
        const out = await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }));
        expect(out).toMatchObject({ status: "failed", jobId, code: "LIVE_PRECHECK_REAUTH_REQUIRED", stage: "publish_requested" });
        expect(h.ops).not.toContain("publish");
        expect((await attemptRow(jobId)).publish_requested_at).toBeNull();
      } finally {
        await owner("update public.distribution_channel_connections set status = 'connected', reauth_reason = null, row_version = row_version + 1 where id = $1", [connId]);
      }
    });

    it("최종 승인 전 live gate 닫힘 → publish를 보내지 않는다", async () => {
      const { jobId } = await liveJob("틈새게이트");
      const h = http(ids());
      const k = hooked([{ match: isRequestPublish, before: async () => void (await setGate(false)) }]);
      try {
        expect(await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }))).toMatchObject({ status: "failed", jobId, code: "LIVE_PRECHECK_LIVE_GATE_CLOSED" });
        expect(h.ops).not.toContain("publish");
      } finally {
        await setGate(true);
      }
    });

    it("최종 승인 RPC는 컨테이너·연결 불일치와 중복 요청을 거부한다(같은 트랜잭션 가드)", async () => {
      const { jobId } = await liveJob("최종승인가드");
      const id = ids();
      let checked = false;
      const h = http(id);
      const k = hooked([
        {
          match: isRequestPublish,
          before: async () => {
            const att = await attemptRow(jobId);
            const call = (over: Record<string, unknown>) =>
              rpc.rpc("distribution_request_live_publish", { p_job_id: jobId, p_attempt_id: att.id, p_worker_id: "qa120-worker-a", p_expected_container_id: id.container, p_expected_connection_id: connId, p_lease_seconds: 60, ...over });
            expect(((await call({ p_expected_container_id: "1999999999999999" })).error as DbErr).message).toMatch(/^CONTAINER_NOT_READY/);
            expect((await call({ p_expected_connection_id: "00000000-0000-4000-8000-0000000000ff" })).data).toEqual({ authorized: false, problem: "connection_changed" });
            expect(((await call({ p_worker_id: "qa120-worker-z" })).error as DbErr).message).toMatch(/^LEASE_NOT_HELD/);
            checked = true;
          },
        },
      ]);
      const out = await runThreadsLiveOnce(worker(h.deps, { getClient: () => k.client }));
      expect(checked).toBe(true);
      expect(out).toMatchObject({ status: "published", jobId, postId: id.post });
      const att = await attemptRow(jobId);
      const again = await rpc.rpc("distribution_request_live_publish", { p_job_id: jobId, p_attempt_id: att.id, p_worker_id: "qa120-worker-a", p_expected_container_id: id.container, p_expected_connection_id: connId, p_lease_seconds: 60 });
      expect(again.error).not.toBeNull(); // 게시 완료 작업: lease 없음 → 거부
      expect(h.ops.filter((o) => o === "publish")).toHaveLength(1);
    });
  });
});
