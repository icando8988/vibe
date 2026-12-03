/**
 * 게시 스위치 화면 상태 PGlite 왕복 — getPublishSwitchBoard core(실제 스위치 읽기·실제 세션 작업 읽기) → 실제 migration 함수.
 * `PGLITE_PROJECT`가 있을 때만 실행. 스위치는 실제 setLiveControl로만 바꾼다. 멈춘 작업은 실제 실행기가 gate 닫힘으로 보류시킨 것.
 * HTTP만 모의(실제 Threads 호출 0, globalThis.fetch 0회). 토큰·키는 실행마다 만든 임시 값.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { ActorResult } from "@/server/distribution/actor-core";
import { decideApproval } from "@/server/distribution/approval-service";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { saveNewConnection } from "@/server/distribution/connections/service";
import { appendDraftRevision, createChannelDraft, createContent } from "@/server/distribution/content-service";
import { composeThreadsWorkerDeps } from "@/server/distribution/live/threads-runtime";
import { runThreadsLiveOnce } from "@/server/distribution/live/threads-worker";
import { getContentDetail } from "@/server/distribution/read";
import { getLiveControls, setLiveControl } from "@/server/distribution/runtime-controls";
import type { ThreadsHttpDeps } from "@/server/distribution/threads/types";
import type { RpcClient } from "@/server/distribution/write-runner";
import { openDb, readSourceOf, rpcClientOf, type Db } from "./pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const ADMIN = "00000000-0000-4000-8000-00000000000c";
const ACC = "17841400000000004";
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
  return { fetch, ops };
}

import { getPublishSwitchBoard, type BoardDeps } from "@/server/distribution/runtime-controls-board-core";
import { rows as readRows, run as readRun } from "@/server/distribution/read";

function boardDeps(app = true): BoardDeps {
  return {
    resolveActor: as,
    readControls: () => getLiveControls(deps()),
    threadsAppSwitchOn: () => app,
    storageReady: () => true,
    readHeldIds: (channel, limit) =>
      readRun(readSourceOf(db, ADMIN), async (s) =>
        (await readRows(s, { table: "distribution_jobs", columns: ["id"], filters: [{ col: "channel", op: "eq", value: channel }, { col: "status", op: "eq", value: "scheduled" }, { col: "hold_reason", op: "eq", value: "live_gate_closed" }], limit })).map((r) => String(r.id)),
      ),
  };
}

describe.skipIf(!PROJECT)("PGlite 왕복: 게시 스위치 화면 상태", () => {
  beforeAll(async () => {
    const opened = await openDb(PROJECT as string, [ADMIN], [], [ADMIN]);
    db = opened.db;
    rpc = rpcClientOf(db, new Set(["distribution_read_channel_credential", "distribution_list_channel_connections"]));
    const c = await saveNewConnection(
      { resolveActor: as, getClient: () => rpc, getKeyring: keyring },
      { channel: "threads", providerAccountId: ACC, accountLabel: "스위치 화면", scopes: ["threads_basic", "threads_content_publish"], expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), token: TOKEN },
    );
    if (c.status !== "ok") throw new Error(`connect ${JSON.stringify(c)}`);
    connId = c.data.id;
  }, 120_000);
  afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

  it("migration 기본: 행 네 개 모두 꺼짐, Threads 닫힘(전역·threads), 멈춘 작업 0", async () => {
    const b = await getPublishSwitchBoard(boardDeps());
    expect(b).toMatchObject({ status: "ok", threads: { open: false, off: ["global_switch", "threads_switch"], heldJobs: { count: 0, more: false } }, instagram: { open: false, liveBuilt: false }, blog: { manualOnly: true } });
    if (b.status !== "ok") throw new Error("board");
    for (const s of ["global", "blog", "threads", "instagram"] as const) expect(b.rows[s]).toMatchObject({ scope: s, dbOn: false });
  }, 120_000);

  it("켬 → 열림과 버전 증가, 앱 스위치 꺼짐이면 닫힘", async () => {
    await setTo("global", true);
    await setTo("threads", true);
    const b = await getPublishSwitchBoard(boardDeps());
    expect(b).toMatchObject({ threads: { open: true, off: [] }, rows: { global: { dbOn: true }, threads: { dbOn: true } } });
    expect(await getPublishSwitchBoard(boardDeps(false))).toMatchObject({ threads: { open: false, off: ["app_switch"] } });
  }, 120_000);

  it("작업을 만든 뒤 threads 스위치를 끄고 실행기를 돌리면 보류된 작업 2건이 세어짐, 공급자 호출 0", async () => {
    const a = await approvedRevision("보류A");
    const b = await approvedRevision("보류B");
    for (const r of [a, b]) {
      const j = await rpc.rpc("distribution_create_job", { p_actor_id: ADMIN, p_draft_revision_id: r.revisionId, p_mode: "live" });
      if (j.error) throw new Error(`job ${JSON.stringify(j.error)}`);
    }
    await setTo("threads", false);
    const p = provider();
    await runThreadsLiveOnce({ ...composeThreadsWorkerDeps({ getClient: () => rpc, getKeyring: keyring, fetch: p.fetch }), liveEnabled: true, leaseSeconds: 120, pollIntervalMs: 0, maxPolls: 6, sleep: async () => {} });
    expect(p.ops).toEqual([]);
    const held = await owner<{ n: string }>("select count(*)::text as n from public.distribution_jobs where status = 'scheduled' and hold_reason = 'live_gate_closed' and channel = 'threads'");
    const board = await getPublishSwitchBoard(boardDeps());
    expect(board).toMatchObject({ threads: { open: false, off: ["threads_switch"], heldJobs: { count: Number(held[0]?.n), more: false } }, instagram: { heldJobs: { count: 0 } } });
    expect(Number(held[0]?.n)).toBe(2);
    await setTo("global", false);
  }, 120_000);

  it("앱 관리자 확인을 지난 비관리자 id도 DB가 막는다: 확인 불가(error), 열림으로 보이지 않음", async () => {
    const nobody = async (): Promise<ActorResult> => ({ ok: true, actorId: "00000000-0000-4000-8000-0000000000ff" });
    const b = await getPublishSwitchBoard({ ...boardDeps(), resolveActor: nobody, readControls: () => getLiveControls({ resolveActor: nobody, getClient: () => rpc }) });
    expect(b).toEqual({ status: "error" });
  }, 120_000);
});
