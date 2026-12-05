/**
 * 쓰레드 자동화 T2 '지금 발행' PGlite 왕복 — publishThreadsNow(실제) → distribution_create_job(실제) → runThreadsLiveOnce(실제) → 실제 migration 함수.
 * `PGLITE_PROJECT`가 있을 때만 실행. 스위치는 실제 D2-a 함수(setLiveControl)로만 켜고 끈다(gate 함수 바꿔 끼우기 없음).
 * HTTP만 모의(실제 Threads 호출 0, globalThis.fetch 0회). 토큰·키는 실행마다 만든 임시 값.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { ActorResult } from "@/server/distribution/actor-core";
import { decideApproval } from "@/server/distribution/approval-service";
import { getThreadsPublishState, publishThreadsNow, type PublishDeps } from "@/server/distribution/automation/threads/publish-core";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { saveNewConnection } from "@/server/distribution/connections/service";
import { appendDraftRevision, createChannelDraft, createContent } from "@/server/distribution/content-service";
import { listJobs } from "@/server/distribution/jobs-read";
import { composeThreadsWorkerDeps } from "@/server/distribution/live/threads-runtime";
import { THREADS_RUNNER_LIMITS } from "@/server/distribution/live/threads-runner";
import { runThreadsLiveOnce } from "@/server/distribution/live/threads-worker";
import { getContentDetail } from "@/server/distribution/read";
import { getLiveControls, setLiveControl } from "@/server/distribution/runtime-controls";
import type { ThreadsHttpDeps } from "@/server/distribution/threads/types";
import type { RpcClient } from "@/server/distribution/write-runner";
import { openDb, readSourceOf, rpcClientOf, type Db } from "./pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const ADMIN = "00000000-0000-4000-8000-00000000000b";
const ACC = "17841400000000003";
const TOKEN = `THpub_${randomBytes(16).toString("hex")}`;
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
const jobsOf = async (contentId: string) => owner<{ id: string; status: string; mode: string }>("select id, status, mode from public.distribution_jobs where content_id = $1", [contentId]);

async function setTo(scope: string, on: boolean) {
  const c = await getLiveControls(deps());
  if (c.status !== "ok") throw new Error("controls");
  const v = c.data.find((x) => x.scope === scope)?.version ?? 1;
  const out = await setLiveControl(deps(), form({ scope, enabled: on ? "on" : "off", expectedVersion: String(v), reason: `${scope} 시험`, confirmLiveControl: "on" }));
  if (out.status !== "ok") throw new Error(`set ${JSON.stringify(out)}`);
}

/** 연결 계정이 지정된 승인된 Threads 리비전 */
async function approvedRevision(title: string, body = `${title} 스레드 본문`): Promise<{ contentId: string; revisionId: string }> {
  const c = await createContent(deps(), form({ title, body: `${title} 원문` }));
  if (c.status !== "ok") throw new Error("content");
  const d = await getContentDetail(readSourceOf(db, ADMIN), c.data.contentId);
  if (d.status !== "ok" || !d.data?.current) throw new Error("detail");
  const v = d.data.current;
  await decideApproval(deps(), form({ subjectType: "content_version", subjectId: v.id, decision: "approved", expectedSubjectHash: v.contentHash, check_facts_checked: "on", check_sources_checked: "on", check_public_ok: "on" }));
  const dr = await createChannelDraft(deps(), form({ contentId: c.data.contentId, channel: "threads" }));
  if (dr.status !== "ok") throw new Error("draft");
  const rev = await appendDraftRevision(deps(), form({ draftId: dr.data.draftId, expectedRevisionNo: "0", expectedContentVersionId: v.id, body, preserveTargetConnectionId: connId, preserveTargetAccountId: ACC }));
  if (rev.status !== "ok") throw new Error(`rev ${JSON.stringify(rev)}`);
  const a = await decideApproval(deps(), form({ subjectType: "draft_revision", subjectId: rev.data.revisionId, decision: "approved", expectedSubjectHash: rev.data.revisionHash, ...REV_CHECKS }));
  if (a.status !== "ok") throw new Error("approve");
  return { contentId: c.data.contentId, revisionId: rev.data.revisionId };
}

type Op = "create" | "status" | "publish" | "permalink";
function provider(opts: { publish?: "ok" | "hang" } = {}) {
  const ops: Op[] = [];
  const fetch: ThreadsHttpDeps["fetch"] = async (url, init) => {
    seqNo += 1;
    const op: Op = url.includes("/threads_publish") ? "publish" : url.endsWith("/threads") ? "create" : url.includes("fields=permalink") ? "permalink" : "status";
    ops.push(op);
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (op === "create") return json(200, { id: `1900000000${String(seqNo).padStart(7, "0")}` });
    if (op === "status") return json(200, { status: "FINISHED" });
    if (op === "publish") {
      if (opts.publish === "hang") return new Promise<Response>((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
      return json(200, { id: `1910000000${String(seqNo).padStart(7, "0")}` });
    }
    return json(200, { permalink: `https://www.threads.net/@vibe/post/Q${seqNo}` });
  };
  return { fetch, ops, hang: opts.publish === "hang" };
}
/** 응답 없음 시험만 쓰는 짧은 제한 시간 — 실제 조립 값(5초)은 runWorker에서 단언한 뒤 바꿔 넣는다(흐름은 그대로, 5초 실제 대기만 없앰) */
const HANG_TIMEOUT_MS = 50;

function publishDeps(p: ReturnType<typeof provider>, app = true): PublishDeps {
  return {
    resolveActor: as,
    getClient: () => rpc,
    appSwitchOn: () => app,
    storageReady: () => true,
    readControls: () => getLiveControls(deps()),
    readContent: (id) => getContentDetail(readSourceOf(db, ADMIN), id),
    listJobs: (id) => listJobs(readSourceOf(db, ADMIN), { contentId: id }),
    runWorker: () => {
      const w = composeThreadsWorkerDeps({ getClient: () => rpc, getKeyring: keyring, fetch: p.fetch });
      expect(w.http?.timeoutMs).toBe(THREADS_RUNNER_LIMITS.providerTimeoutMs);
      expect(THREADS_RUNNER_LIMITS.providerTimeoutMs).toBe(5_000);
      return runThreadsLiveOnce({
        ...w,
        http: p.hang && w.http ? { ...w.http, timeoutMs: HANG_TIMEOUT_MS } : w.http,
        liveEnabled: app,
        leaseSeconds: 120,
        pollIntervalMs: 0,
        maxPolls: 6,
        sleep: async () => {},
      });
    },
  };
}

describe.skipIf(!PROJECT)("PGlite 왕복: 쓰레드 지금 발행", () => {
  beforeAll(async () => {
    const opened = await openDb(PROJECT as string, [ADMIN], [], [ADMIN]);
    db = opened.db;
    rpc = rpcClientOf(db, new Set(["distribution_read_channel_credential", "distribution_list_channel_connections"]));
    expect(opened.applied).toContain("20261201010000_distribution_runtime_controls.sql");
    const c = await saveNewConnection(
      { resolveActor: as, getClient: () => rpc, getKeyring: keyring },
      { channel: "threads", providerAccountId: ACC, accountLabel: "지금 발행", scopes: ["threads_basic", "threads_content_publish"], expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), token: TOKEN },
    );
    if (c.status !== "ok") throw new Error(`connect ${JSON.stringify(c)}`);
    connId = c.data.id;
  }, 120_000);
  afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

  it("스위치 기본 꺼짐: publish_off, 작업 0, 공급자 호출 0, 화면 상태 off", async () => {
    const r = await approvedRevision("꺼짐");
    const p = provider();
    const out = await publishThreadsNow(publishDeps(p), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(out).toEqual({ notice: "publish_off", jobId: null });
    expect(await jobsOf(r.contentId)).toEqual([]);
    expect(p.ops).toEqual([]);
    expect(await getThreadsPublishState(publishDeps(p), r.contentId)).toMatchObject({ status: "ok", enabled: false, off: ["global_switch", "threads_switch"], block: "off", canPublish: false });
  }, 120_000);

  it("켬: 게시 1회, 작업 published와 게시 주소 기록, 두 번째 클릭은 publish_already_queued(게시 0 추가), 화면 상태 published", async () => {
    await setTo("global", true);
    await setTo("threads", true);
    const r = await approvedRevision("정상");
    const p = provider();
    const out = await publishThreadsNow(publishDeps(p), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(out.notice).toBe("publish_done");
    const rows = await jobsOf(r.contentId);
    expect(rows).toEqual([{ id: out.jobId, status: "published", mode: "live" }]);
    expect(p.ops.filter((o) => o === "publish")).toHaveLength(1);
    const st = await getThreadsPublishState(publishDeps(p), r.contentId);
    expect(st).toMatchObject({ status: "ok", enabled: true, block: "published", canPublish: false, latestJob: { jobId: out.jobId, status: "published" } });
    expect(st.status === "ok" && st.latestJob?.externalUrl).toMatch(/^https:\/\/www\.threads\.net\/@vibe\/post\/Q\d+$/);

    const again = await publishThreadsNow(publishDeps(p), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(again).toEqual({ notice: "publish_already_queued", jobId: null });
    expect(p.ops.filter((o) => o === "publish")).toHaveLength(1);
    expect(await jobsOf(r.contentId)).toHaveLength(1);
  }, 120_000);

  it("본문 501자는 publish_text_invalid, 작업 0, 공급자 호출 0", async () => {
    const r = await approvedRevision("길이", "가".repeat(501));
    const p = provider();
    const out = await publishThreadsNow(publishDeps(p), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(out.notice).toBe("publish_text_invalid");
    expect(await jobsOf(r.contentId)).toEqual([]);
    expect(p.ops).toEqual([]);
  }, 120_000);

  it("게시 응답 유실: publish_unknown, 화면 상태 unknown으로 재발행 막힘, 다시 눌러도 게시 요청 추가 0", async () => {
    const r = await approvedRevision("유실");
    const p = provider({ publish: "hang" });
    const out = await publishThreadsNow(publishDeps(p), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(out.notice).toBe("publish_unknown");
    expect(p.ops.filter((o) => o === "publish")).toHaveLength(1);
    const st = await getThreadsPublishState(publishDeps(p), r.contentId);
    expect(st).toMatchObject({ status: "ok", block: "unknown", canPublish: false, latestJob: { jobId: out.jobId, status: "unknown" } });
    const again = await publishThreadsNow(publishDeps(p), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(again.notice).toBe("publish_already_queued");
    expect(p.ops.filter((o) => o === "publish")).toHaveLength(1);
  }, 120_000);

  it("DB 스위치가 켜져 있어도 앱 스위치가 꺼져 있으면 publish_off, 작업 0", async () => {
    const r = await approvedRevision("앱꺼짐");
    const p = provider();
    const out = await publishThreadsNow(publishDeps(p, false), form({ contentId: r.contentId, draftRevisionId: r.revisionId, confirmPublish: "on" }));
    expect(out.notice).toBe("publish_off");
    expect(await jobsOf(r.contentId)).toEqual([]);
    expect(p.ops).toEqual([]);
    await setTo("threads", false);
    await setTo("global", false);
  }, 120_000);
});
