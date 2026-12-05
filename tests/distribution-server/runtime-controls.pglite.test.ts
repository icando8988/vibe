/**
 * LIVE-GATE D2-a — migration 20261201010000 운영 스위치 + gate 교체 PGlite 왕복.
 * `PGLITE_PROJECT`가 있을 때만 실행(평소 npm test에서는 건너뜀 — 통과로 세지 않음).
 * 실행: PGLITE_PROJECT=<dir> npx vitest run tests/distribution-server/runtime-controls.pglite.test.ts
 * 이 파일은 gate를 덮어쓰지 않는다(실제 교체된 gate 본문을 시험). 실제 Supabase·Meta 호출 없음(fetch 0회).
 * PGlite는 단일 연결 — 동시 변경은 행 잠금·버전 논리만 확인한다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActorResult } from "@/server/distribution/actor-core";
import { decideApproval } from "@/server/distribution/approval-service";
import { appendDraftRevision, createChannelDraft, createContent } from "@/server/distribution/content-service";
import { getJobDetail } from "@/server/distribution/jobs-read";
import { getContentDetail } from "@/server/distribution/read";
import { getLiveControls, setLiveControl, type LiveControl } from "@/server/distribution/runtime-controls";
import { writeNoticeOf } from "@/server/distribution/write-notice";
import type { RpcClient } from "@/server/distribution/write-runner";
import { openDb, readSourceOf, rpcClientOf, type Db } from "./pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const MIGRATION = "20261201010000_distribution_runtime_controls.sql";
const U = {
  admin: "00000000-0000-4000-8000-00000000000a",
  admin2: "00000000-0000-4000-8000-00000000000b",
  pending: "00000000-0000-4000-8000-0000000000c1",
  member: "00000000-0000-4000-8000-0000000000d1",
};
const REV_CHECKS = { check_matches_content: "on", check_facts_checked: "on", check_links_checked: "on", check_media_rights_checked: "on" };
const fetchSpy = vi.spyOn(globalThis, "fetch");

let db: Db;
let rpc: RpcClient;
const as = (id: string) => async (): Promise<ActorResult> => ({ ok: true, actorId: id });
const deps = (id = U.admin) => ({ resolveActor: as(id), getClient: () => rpc });
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const read = () => readSourceOf(db, U.admin);

async function owner<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec("set role supa_owner");
  try {
    return (await db.query(sql, params)).rows as T[];
  } finally {
    await db.exec("reset role");
  }
}
async function controls(): Promise<Record<string, LiveControl>> {
  const out = await getLiveControls(deps());
  if (out.status !== "ok") throw new Error(`get ${JSON.stringify(out)}`);
  return Object.fromEntries(out.data.map((c) => [c.scope, c]));
}
/** 현재 버전으로 스위치를 바꾼다(실패면 예외). */
async function setTo(scope: string, on: boolean, who = U.admin) {
  const v = (await controls())[scope]?.version ?? 1;
  const out = await setLiveControl(deps(who), form({ scope, enabled: on ? "on" : "off", expectedVersion: String(v), reason: `${scope} ${on ? "켬" : "끔"} 시험`, confirmLiveControl: "on" }));
  if (out.status !== "ok") throw new Error(`set ${JSON.stringify(out)}`);
  return out.data;
}
const gate = async (rev: string | null) => (await owner<{ g: boolean }>("select public.distribution_live_gate($1::uuid) as g", [rev]))[0]?.g;
const eventCount = async () => Number((await owner<{ n: string }>("select count(*) as n from public.distribution_runtime_control_events"))[0]?.n);

let seq = 0;
/** 승인된 채널 리비전(연결 없음). */
async function approvedRevision(channel: "threads" | "instagram" | "blog") {
  seq += 1;
  const title = `운영 스위치 ${channel} ${seq}`;
  const c = await createContent(deps(), form({ title, body: `${title} 원문` }));
  if (c.status !== "ok") throw new Error("content");
  const d = await getContentDetail(read(), c.data.contentId);
  if (d.status !== "ok" || !d.data?.current) throw new Error("detail");
  const v = d.data.current;
  await decideApproval(deps(), form({ subjectType: "content_version", subjectId: v.id, decision: "approved", expectedSubjectHash: v.contentHash, check_facts_checked: "on", check_sources_checked: "on", check_public_ok: "on" }));
  const dr = await createChannelDraft(deps(), form({ contentId: c.data.contentId, channel }));
  if (dr.status !== "ok") throw new Error("draft");
  const rev = await appendDraftRevision(deps(), form({ draftId: dr.data.draftId, expectedRevisionNo: "0", expectedContentVersionId: v.id, body: `${title} 본문` }));
  if (rev.status !== "ok") throw new Error(`rev ${JSON.stringify(rev)}`);
  const a = await decideApproval(deps(), form({ subjectType: "draft_revision", subjectId: rev.data.revisionId, decision: "approved", expectedSubjectHash: rev.data.revisionHash, ...REV_CHECKS }));
  if (a.status !== "ok") throw new Error("approve");
  return rev.data.revisionId;
}
const createLive = (rev: string) => rpc.rpc("distribution_create_job", { p_actor_id: U.admin, p_draft_revision_id: rev, p_mode: "live" });

describe.skipIf(!PROJECT)("PGlite 왕복: 운영 스위치(20261201010000)", () => {
  beforeAll(async () => {
    const opened = await openDb(PROJECT as string, [U.admin, U.admin2, U.pending, U.member], [U.pending], [U.admin, U.admin2, U.pending]);
    db = opened.db;
    rpc = rpcClientOf(db, new Set());
    expect(opened.applied).toContain(MIGRATION);
  }, 120_000);
  afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

  it("시드: 4행 모두 꺼짐·버전 1, 이벤트 0, 승인된 리비전도 gate false", async () => {
    const c = await controls();
    expect(Object.keys(c)).toEqual(["global", "blog", "threads", "instagram"]);
    expect(Object.values(c).every((x) => !x.liveEnabled && x.version === 1 && x.updatedBy === null)).toBe(true);
    expect(await eventCount()).toBe(0);
    expect(await gate(await approvedRevision("threads"))).toBe(false);
  }, 120_000);

  it("ACL: 두 표는 anon·authenticated·service_role 모두 권한 없음, 함수는 service_role만", async () => {
    const t = await owner<{ r: string; s: boolean; i: boolean; u: boolean; d: boolean; tr: boolean }>(
      `select r, has_table_privilege(r, t, 'SELECT') s, has_table_privilege(r, t, 'INSERT') i, has_table_privilege(r, t, 'UPDATE') u,
              has_table_privilege(r, t, 'DELETE') d, has_table_privilege(r, t, 'TRUNCATE') tr
       from unnest(array['anon','authenticated','service_role']) r,
            unnest(array['public.distribution_runtime_controls','public.distribution_runtime_control_events']) t`,
    );
    expect(t.length).toBe(6);
    expect(t.every((x) => !x.s && !x.i && !x.u && !x.d && !x.tr)).toBe(true);
    const f = await owner<{ n: string; a: boolean; u: boolean; s: boolean; d: boolean }>(
      `select p.proname n, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
              has_function_privilege('service_role', p.oid, 'EXECUTE') s, p.prosecdef d
       from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
       where ns.nspname = 'public' and p.proname in ('distribution_set_live_control','distribution_get_live_controls','distribution_live_gate','distribution_runtime_controls_guard')
       order by p.proname`,
    );
    expect(f).toEqual([
      { n: "distribution_get_live_controls", a: false, u: false, s: true, d: true },
      { n: "distribution_live_gate", a: false, u: false, s: false, d: true },
      { n: "distribution_runtime_controls_guard", a: false, u: false, s: false, d: false },
      { n: "distribution_set_live_control", a: false, u: false, s: true, d: true },
    ]);
  });

  it("소유자 직접 쓰기도 트리거가 막는다: update·insert·delete·truncate, 이벤트 insert·update·delete·truncate", async () => {
    // 행 단위 트리거는 대상 행이 있어야 실행되므로 이벤트 행을 먼저 2건 만든다(켬 → 끔, 결과는 처음과 같은 꺼짐).
    await setTo("instagram", true);
    await setTo("instagram", false);
    const events = await eventCount();
    expect(events).toBeGreaterThanOrEqual(2);
    const bad = [
      "update public.distribution_runtime_controls set live_enabled = true, version = version + 1, updated_by = gen_random_uuid() where scope = 'global'",
      "insert into public.distribution_runtime_controls (scope, reason) values ('global', 'x')",
      "delete from public.distribution_runtime_controls where scope = 'blog'",
      "truncate public.distribution_runtime_controls",
      "insert into public.distribution_runtime_control_events (scope, from_enabled, to_enabled, from_version, to_version, reason, actor_id) values ('global', false, true, 1, 2, 'x', gen_random_uuid())",
      "update public.distribution_runtime_control_events set reason = 'x'",
      "delete from public.distribution_runtime_control_events",
      "truncate public.distribution_runtime_control_events",
    ];
    for (const sql of bad) await expect(owner(sql), sql).rejects.toThrow();
    const c = await controls();
    expect(Object.values(c).every((x) => !x.liveEnabled)).toBe(true);
    expect(c.global?.version).toBe(1);
    expect(await eventCount()).toBe(events);
  });

  it("변경: 켬 → 버전 2·이벤트 1, 같은 상태 재요청은 낡은 버전이어도 무변경, 다른 상태로 낡은 버전이면 충돌", async () => {
    const before = await eventCount();
    const on = await setLiveControl(deps(), form({ scope: "blog", enabled: "on", expectedVersion: "1", reason: "블로그 켬", confirmLiveControl: "on" }));
    expect(on).toEqual({ status: "ok", data: { scope: "blog", liveEnabled: true, version: 2, changed: true } });
    expect(await eventCount()).toBe(before + 1);
    const ev = (await owner<Record<string, unknown>>("select scope, from_enabled, to_enabled, from_version, to_version, reason, actor_id from public.distribution_runtime_control_events order by id desc limit 1"))[0];
    expect(ev).toEqual({ scope: "blog", from_enabled: false, to_enabled: true, from_version: 1, to_version: 2, reason: "블로그 켬", actor_id: U.admin });
    expect((await controls()).blog).toMatchObject({ liveEnabled: true, version: 2, reason: "블로그 켬", updatedBy: U.admin });

    const again = await setLiveControl(deps(U.admin2), form({ scope: "blog", enabled: "on", expectedVersion: "1", reason: "다시 켬", confirmLiveControl: "on" }));
    expect(again).toEqual({ status: "ok", data: { scope: "blog", liveEnabled: true, version: 2, changed: false } });
    expect(await eventCount()).toBe(before + 1);
    expect((await controls()).blog).toMatchObject({ version: 2, reason: "블로그 켬", updatedBy: U.admin });

    const stale = await setLiveControl(deps(U.admin2), form({ scope: "blog", enabled: "off", expectedVersion: "1", reason: "끔", confirmLiveControl: "on" }));
    expect(writeNoticeOf(stale)).toBe("conflict_version");
    // 두 번째 승인 관리자(공동 관리자)는 최신 버전으로 끌 수 있다
    expect(await setTo("blog", false, U.admin2)).toEqual({ scope: "blog", liveEnabled: false, version: 3, changed: true });
    expect(await eventCount()).toBe(before + 2);
  });

  it("권한: 승인 전 관리자·일반 회원은 변경·읽기 모두 forbidden", async () => {
    for (const who of [U.pending, U.member]) {
      const s = await setLiveControl(deps(who), form({ scope: "global", enabled: "on", expectedVersion: "1", reason: "x", confirmLiveControl: "on" }));
      expect(s.status === "db_error" && s.error.code).toBe("forbidden");
      const g = await getLiveControls(deps(who));
      expect(g.status === "db_error" && g.error.code).toBe("forbidden");
    }
    expect((await controls()).global).toMatchObject({ liveEnabled: false, version: 1 });
  });

  it("RPC 직접 호출: 없는 범위·사유 공백·사유 501자·enabled null은 거절, 행 그대로", async () => {
    const call = (o: Record<string, unknown>) =>
      rpc.rpc("distribution_set_live_control", { p_actor_id: U.admin, p_scope: "global", p_enabled: true, p_expected_version: 1, p_reason: "x", ...o });
    for (const o of [{ p_scope: "facebook" }, { p_scope: null }, { p_reason: "   " }, { p_reason: "가".repeat(501) }, { p_enabled: null }]) {
      expect((await call(o)).error, JSON.stringify(o).slice(0, 40)).not.toBeNull();
    }
    expect((await controls()).global).toMatchObject({ liveEnabled: false, version: 1 });
  });

  it("gate 진리표: 전역·채널 둘 다 켜져야 true, 다른 채널 영향 없음, 없는 리비전·null은 false", async () => {
    const th = await approvedRevision("threads");
    const ig = await approvedRevision("blog"); // 다른 채널(Instagram 초안은 2026-12-06부터 만들 수 없음)
    expect([await gate(th), await gate(ig)]).toEqual([false, false]);
    await setTo("threads", true);
    expect(await gate(th)).toBe(false); // 전역 꺼짐
    await setTo("global", true);
    expect([await gate(th), await gate(ig)]).toEqual([true, false]);
    expect(await gate(null)).toBe(false);
    expect(await gate("99999999-9999-4999-8999-999999999999")).toBe(false);
    await setTo("threads", false);
    expect(await gate(th)).toBe(false); // 채널 꺼짐
    await setTo("global", false);
  }, 120_000);

  it("실제 경로: 켜면 live 작업 생성, 끄면 선점이 live_gate_closed로 보류, 다시 켜도 보류는 남고 취소로 정리(D2-b 해제는 범위 밖)", async () => {
    const rev = await approvedRevision("threads");
    const closed = await createLive(rev);
    expect(JSON.stringify(closed.error)).toContain("LIVE_GATE_CLOSED");

    await setTo("global", true);
    await setTo("threads", true);
    const made = await createLive(rev);
    if (made.error || typeof made.data !== "string") throw new Error(`job ${JSON.stringify(made.error)}`);
    const jobId = made.data;

    await setTo("global", false);
    const claim = await rpc.rpc("distribution_claim_threads_live_job", { p_worker_id: "runtime-controls-test", p_lease_seconds: 120 });
    expect(claim.error).toBeNull();
    expect(claim.data).toEqual({ claimed: false });
    let j = await getJobDetail(read(), jobId);
    if (j.status !== "ok" || !j.data) throw new Error("job");
    expect([j.data.job.status, j.data.job.holdReason, j.data.job.attempts]).toEqual(["scheduled", "live_gate_closed", 0]);

    // 게시 기반 후보(BE-THREADS-PUBLISH-BASE-20261204): D2-b 보류 해제는 이번 범위 밖이다. 다시 켜도 보류는 남고, 취소로 정리한다.
    await setTo("global", true);
    j = await getJobDetail(read(), jobId);
    if (j.status !== "ok" || !j.data) throw new Error("job");
    expect([j.data.job.status, j.data.job.holdReason]).toEqual(["scheduled", "live_gate_closed"]);

    // 정리: 작업 취소, 스위치 원래대로
    const cancel = await rpc.rpc("distribution_cancel_job", { p_actor_id: U.admin, p_job_id: jobId, p_expected_version: j.data.job.version, p_reason: "시험 정리" });
    expect(cancel.error).toBeNull();
    await setTo("threads", false);
    await setTo("global", false);
  }, 120_000);
});
