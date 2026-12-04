/**
 * HOME-08 B2 관리자 판정부 — 양식 해석, km 변환, DB 오류 안내, RPC 인수·반환 모양이 B1 migration과 같은지.
 * 실제 DB 없음. B1 SQL 원문과 PGlite 실제 응답 자료(합성 값)를 읽어 대조한다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  loadTrainingAdminOverview,
  parseApproveForm,
  parseClearEntryForm,
  parseKmToMeters,
  parseRejectForm,
  parseRepublishForm,
  parseSetEntryForm,
  parseStartDateForm,
  parseTrainingAdminOverview,
  parseWithdrawForm,
  runTrainingWrite,
  TRAINING_NOTICE_TEXT,
  TRAINING_NOTICES,
  TRAINING_RPC,
  trainingNoticeOfDbError,
  type TrainingAdminDeps,
} from "@/server/training/admin-core";

const SQL = readFileSync(new URL("../../supabase/migrations/20261204130000_training_admin_manual.sql", import.meta.url), "utf8");
const FIX = JSON.parse(readFileSync(new URL("./fixtures/b1-pglite-responses.json", import.meta.url), "utf8"));
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
// KST 2026-12-02 00:30 (UTC 12-01 15:30) — 자정 경계
const NOW = new Date("2026-12-01T15:30:00Z");
const ID = "7cb0bf84-35a1-4899-b32e-6c6428e69683";
const DG = "a".repeat(64);

/** SQL에서 public 함수의 인수 이름 목록을 읽는다. */
function sqlParams(fn: string): string[] {
  const m = new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`, "i").exec(SQL.replace(/\s+/g, " "));
  if (!m) throw new Error(`없음 ${fn}`);
  return (m[1] ?? "").split(",").map((p) => p.trim().split(" ")[0] ?? "").filter(Boolean);
}

describe("RPC 이름·인수가 B1 migration과 같다", () => {
  it.each([
    ["setEntry", parseSetEntryForm(form({ date: "2026-12-01", kind: "distance", km: "38.5", expectedSeq: "" }), NOW)],
    ["clearEntry", parseClearEntryForm(form({ date: "2026-12-01", expectedSeq: "3", reason: "잘못 입력" }))],
    ["setStartDate", parseStartDateForm(form({ startDate: "", expectedVersion: "1" }), NOW)],
    ["approve", parseApproveForm(form({ snapshotId: ID, digest: DG, confirmApprove: "on" }))],
    ["reject", parseRejectForm(form({ snapshotId: ID, reason: "확인 필요" }))],
    ["withdraw", parseWithdrawForm(form({ reason: "잠시 내림", confirmWithdraw: "on" }))],
    ["republish", parseRepublishForm(form({}))],
  ] as const)("%s", (key, parsed) => {
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const fn = TRAINING_RPC[key];
    expect(Object.keys(parsed.params)).toEqual(sqlParams(fn));
    expect(SQL).toContain(`grant execute on function public.${fn}(`);
  });
  it("overview는 p_days 하나", () => expect(sqlParams(TRAINING_RPC.overview)).toEqual(["p_days"]));
});

describe("parseKmToMeters (부동소수 없음)", () => {
  it.each([
    ["38.5", 38_500], ["0.001", 1], ["400", 400_000], ["0.3", 300], ["12.345", 12_345], [" 38.5 ", 38_500], ["1.10", 1_100],
  ])("%s → %d", (s, m) => expect(parseKmToMeters(s)).toBe(m));
  it.each(["0", "0.000", "0.0005", "400.001", "401", "-1", "1e3", "1,000", "", "38.", ".5", "abc", "１２"])("%s → null", (s) => {
    expect(parseKmToMeters(s)).toBeNull();
  });
});

describe("양식 해석", () => {
  it("날짜 기록: 거리, 쉬는 날, 기존 seq", () => {
    expect(parseSetEntryForm(form({ date: "2026-12-02", kind: "distance", km: "38.5", expectedSeq: "" }), NOW)).toEqual({
      ok: true, params: { p_date: "2026-12-02", p_kind: "distance", p_meters: 38_500, p_expected_seq: null, p_reason: null },
    });
    expect(parseSetEntryForm(form({ date: "2026-12-01", kind: "rest", expectedSeq: "7", reason: "  정정  " }), NOW)).toEqual({
      ok: true, params: { p_date: "2026-12-01", p_kind: "rest", p_meters: null, p_expected_seq: 7, p_reason: "정정" },
    });
  });
  it("날짜 기록 오류", () => {
    const f = (o: Record<string, string>) => parseSetEntryForm(form({ date: "2026-12-01", kind: "distance", km: "1", expectedSeq: "", ...o }), NOW);
    expect(f({ date: "2026-12-03" })).toMatchObject({ ok: false, notice: "future_date", fields: ["date"] });
    expect(f({ date: "2026-02-30" })).toMatchObject({ ok: false, notice: "invalid_date" });
    expect(f({ kind: "walk" })).toMatchObject({ ok: false, notice: "invalid_kind" });
    expect(f({ kind: "rest", km: "3" })).toMatchObject({ ok: false, notice: "invalid_kind", fields: ["km"] });
    expect(f({ km: "0" })).toMatchObject({ ok: false, notice: "invalid_distance", fields: ["km"] });
    expect(f({ expectedSeq: "0" })).toMatchObject({ ok: false, notice: "invalid" });
    expect(f({ expectedSeq: "abc" })).toMatchObject({ ok: false, notice: "invalid" });
    expect(f({ reason: "😀".repeat(501) })).toMatchObject({ ok: false, notice: "reason_too_long" });
    expect(f({ reason: "😀".repeat(500) }).ok).toBe(true);
  });
  it("KST 자정 경계: UTC로는 12-01이어도 KST 12-02는 오늘", () => {
    expect(parseSetEntryForm(form({ date: "2026-12-02", kind: "rest", expectedSeq: "" }), NOW).ok).toBe(true);
  });
  it("지우기·시작일·승인·반려·중단·다시 공개", () => {
    expect(parseClearEntryForm(form({ date: "2026-12-01", expectedSeq: "3" }))).toMatchObject({ ok: false, notice: "reason_required" });
    expect(parseClearEntryForm(form({ date: "2026-12-01", expectedSeq: "", reason: "x" }))).toMatchObject({ ok: false, notice: "invalid" });
    expect(parseStartDateForm(form({ startDate: "", expectedVersion: "2" }), NOW)).toEqual({ ok: true, params: { p_date: null, p_expected_version: 2, p_reason: null } });
    expect(parseStartDateForm(form({ startDate: "2026-12-03", expectedVersion: "2" }), NOW)).toMatchObject({ ok: false, notice: "future_date" });
    expect(parseStartDateForm(form({ startDate: "2026-12-01" }), NOW)).toMatchObject({ ok: false, notice: "invalid", fields: ["expectedVersion"] });
    expect(parseApproveForm(form({ snapshotId: ID, digest: DG }))).toMatchObject({ ok: false, notice: "confirm_required" });
    expect(parseApproveForm(form({ snapshotId: ID, digest: "A".repeat(64), confirmApprove: "on" }))).toMatchObject({ ok: false, notice: "invalid", fields: ["digest"] });
    expect(parseApproveForm(form({ snapshotId: "not-a-uuid", digest: DG, confirmApprove: "on" }))).toMatchObject({ ok: false, fields: ["snapshotId"] });
    const up = parseApproveForm(form({ snapshotId: ID.toUpperCase(), digest: DG, confirmApprove: "on" }));
    expect(up.ok && up.params.p_snapshot_id).toBe(ID);
    expect(parseRejectForm(form({ snapshotId: ID, reason: " " }))).toMatchObject({ ok: false, notice: "reason_required" });
    expect(parseWithdrawForm(form({ reason: "x" }))).toMatchObject({ ok: false, notice: "confirm_required" });
    expect(parseWithdrawForm(form({ confirmWithdraw: "on" }))).toMatchObject({ ok: false, notice: "reason_required" });
    expect(parseRepublishForm(form({ reason: "다시" }))).toEqual({ ok: true, params: { p_reason: "다시" } });
  });
});

describe("DB 오류 → 안내", () => {
  it("B1 SQL이 내는 모든 오류 코드가 안내로 바뀐다(uncertain 아님)", () => {
    const codes = [...new Set([...SQL.matchAll(/training_fail\('([A-Z_]+)'/g)].map((m) => m[1]))];
    expect(codes.length).toBeGreaterThanOrEqual(17);
    for (const c of codes) expect(trainingNoticeOfDbError({ code: "P0001", message: c }), c).not.toBe("uncertain");
  });
  it("PGlite 실제 오류 모양", () => {
    expect(trainingNoticeOfDbError(FIX.errors.ENTRY_CHANGED)).toBe("entry_changed");
    expect(trainingNoticeOfDbError(FIX.errors.FUTURE_DATE)).toBe("future_date");
    expect(trainingNoticeOfDbError(FIX.errors.DIGEST_MISMATCH)).toBe("digest_mismatch");
    expect(trainingNoticeOfDbError(FIX.errors.REASON_REQUIRED)).toBe("reason_required");
    expect(trainingNoticeOfDbError(FIX.errors.VERSION_CONFLICT)).toBe("version_conflict");
    // B1 r2: 중단 전 대기본 승인은 NOT_PENDING, 기록 없는 재공개는 NO_ENTRIES
    expect(trainingNoticeOfDbError(FIX.errors.NOT_PENDING)).toBe("not_pending");
    expect(trainingNoticeOfDbError(FIX.errors.NO_ENTRIES)).toBe("no_entries");
  });
  it("실행 권한 없음은 거부, 모르는 것은 uncertain", () => {
    expect(trainingNoticeOfDbError({ code: "42501", message: "permission denied for function training_admin_approve" })).toBe("denied");
    expect(trainingNoticeOfDbError({ code: "42501", message: "FORBIDDEN" })).toBe("denied");
    expect(trainingNoticeOfDbError({ code: "08006", message: "connection lost" })).toBe("uncertain");
    expect(trainingNoticeOfDbError(null)).toBe("uncertain");
    expect(trainingNoticeOfDbError({ message: "toString" })).toBe("uncertain");
  });
  it("모든 안내 코드에 쉬운 말 문구가 있다", () => {
    for (const n of TRAINING_NOTICES) expect(TRAINING_NOTICE_TEXT[n].length).toBeGreaterThan(5);
  });
});

describe("runTrainingWrite", () => {
  const mk = (opts: { admin?: "ok" | "denied" | "not_ready"; client?: boolean; rpc?: () => Promise<{ data: unknown; error: unknown }> } = {}) => {
    const log: string[] = [];
    const calls: Array<[string, unknown]> = [];
    const deps: TrainingAdminDeps = {
      resolveAdmin: async () => (log.push("admin"), opts.admin && opts.admin !== "ok" ? { ok: false, reason: opts.admin } : { ok: true }),
      getClient: async () => (log.push("client"), opts.client === false ? null : {
        rpc: (fn: string, p?: unknown) => (calls.push([fn, p]), (opts.rpc ?? (async () => ({ data: { changed: true }, error: null })))()),
      }),
    };
    return { deps, log, calls };
  };
  const good = parseSetEntryForm(form({ date: "2026-12-01", kind: "distance", km: "1", expectedSeq: "" }), NOW);

  it("양식 오류면 관리자 확인·RPC 없이 실패", async () => {
    const t = mk();
    const out = await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, parseSetEntryForm(form({ date: "x" }), NOW));
    expect(out).toEqual({ status: "failed", notice: "invalid_date", fields: ["date"] });
    expect(t.log).toEqual([]);
  });
  it("관리자 아님·준비 안 됨·client 없음", async () => {
    let t = mk({ admin: "denied" });
    expect(await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "denied" });
    expect(t.calls).toEqual([]);
    t = mk({ admin: "not_ready" });
    expect(await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "not_ready" });
    t = mk({ client: false });
    expect(await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "not_ready" });
    expect(t.calls).toEqual([]);
  });
  it("성공: RPC 한 번, 정확한 이름과 인수, changed 그대로", async () => {
    const t = mk({ rpc: async () => FIX.calls.setEntrySame });
    expect(await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, good)).toEqual({ status: "ok", changed: false });
    expect(t.calls).toEqual([["training_admin_set_entry", { p_date: "2026-12-01", p_kind: "distance", p_meters: 1000, p_expected_seq: null, p_reason: null }]]);
    expect(t.log).toEqual(["admin", "client"]);
  });
  it("PGlite 실제 성공 응답 10종은 모두 성공으로 읽힌다", async () => {
    for (const [k, v] of Object.entries(FIX.calls) as Array<[string, { data: unknown; error: unknown }]>) {
      const t = mk({ rpc: async () => v });
      expect((await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, good)).status, k).toBe("ok");
    }
  });
  it("DB 오류는 안내로, 예외·응답 모양 이상은 uncertain(자동 재시도 없음)", async () => {
    expect(await runTrainingWrite(mk({ rpc: async () => ({ data: null, error: FIX.errors.ENTRY_CHANGED }) }).deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "entry_changed" });
    const t = mk({ rpc: () => Promise.reject(new Error("timeout")) });
    expect(await runTrainingWrite(t.deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "uncertain" });
    expect(t.calls).toHaveLength(1);
    expect(await runTrainingWrite(mk({ rpc: async () => ({ data: { seq: 1 }, error: null }) }).deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "uncertain" });
    expect(await runTrainingWrite(mk({ rpc: async () => ({ data: null, error: null }) }).deps, TRAINING_RPC.setEntry, good)).toMatchObject({ notice: "uncertain" });
  });
});

describe("관리자 화면 자료", () => {
  it("PGlite 실제 overview(승인본+대기본, 중단 뒤)를 읽는다", () => {
    const both = parseTrainingAdminOverview(FIX.overviewBoth);
    expect(both).not.toBeNull();
    expect(both?.approved?.content.source).toBe("admin_manual");
    expect(both?.pending?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(both?.entries.some((e) => e.action === "clear")).toBe(true);
    expect(both?.events.length).toBeGreaterThan(0);
    for (const e of both?.events ?? []) expect(Object.keys(e).sort()).toEqual(["at", "byMe", "date", "reason", "type"]);
    const after = parseTrainingAdminOverview(FIX.overviewAfterWithdraw);
    expect(after?.approved).toBeNull();
    // B1 r2: 중단이 남은 대기본도 무효로 돌린다
    expect(after?.pending).toBeNull();
    const again = parseTrainingAdminOverview(FIX.overviewAfterRepublish);
    expect(again?.approved).toBeNull();
    expect(again?.pending?.id).not.toBe(both?.pending?.id);
  });
  it("모양이 틀리면 null", () => {
    const base = FIX.overviewBoth;
    for (const bad of [
      null, [], { ...base, today: "x" }, { ...base, settings: { ...base.settings, activeSource: "strava" } },
      { ...base, settings: { ...base.settings, version: 0 } }, { ...base, pending: { ...base.pending, digest: "x" } },
      { ...base, approved: { ...base.approved, content: { ...base.approved.content, source: "self_record" } } },
      { ...base, entries: [{ date: "2026-12-01", seq: 1, action: "set", kind: "distance", meters: null }] },
      { ...base, events: [{ type: "hacked", at: base.events[0].at, byMe: true, reason: null }] }, { ...base, entries: "x" },
    ]) expect(parseTrainingAdminOverview(bad)).toBeNull();
  });
  it("loadTrainingAdminOverview: p_days 62로 한 번, 실패 상태는 짐작하지 않음", async () => {
    const calls: Array<[string, unknown]> = [];
    const deps = (rpc: () => Promise<{ data: unknown; error: unknown }>, admin: "ok" | "denied" = "ok"): TrainingAdminDeps => ({
      resolveAdmin: async () => (admin === "ok" ? { ok: true } : { ok: false, reason: "denied" }),
      getClient: async () => ({ rpc: (fn: string, p?: unknown) => (calls.push([fn, p]), rpc()) }),
    });
    const ok = await loadTrainingAdminOverview(deps(async () => ({ data: FIX.overviewBoth, error: null })));
    expect(ok.status).toBe("ok");
    expect(calls).toEqual([["training_admin_overview", { p_days: 62 }]]);
    expect((await loadTrainingAdminOverview(deps(async () => ({ data: null, error: null }), "denied"))).status).toBe("denied");
    expect((await loadTrainingAdminOverview(deps(async () => ({ data: null, error: { code: "42501", message: "FORBIDDEN" } })))).status).toBe("denied");
    expect((await loadTrainingAdminOverview(deps(async () => ({ data: { x: 1 }, error: null })))).status).toBe("error");
    expect((await loadTrainingAdminOverview(deps(() => Promise.reject(new Error("x"))))).status).toBe("error");
  });
});
