/**
 * 허브 사진 정리(순수) + 매일 정리 cron 단계. 가짜 자료만.
 * count면 지우지 않고 전체 수만(상한 없음)·100개씩·하루 500 총량(오늘 지운 수를 뺌)·다시 확인에서 빠진 경로는 안 지움·시간 예산·함수 없음은 not_installed·
 * 관리자 설정 거절·cron은 한 단계가 실패해도 다음 단계를 돈다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLEANUP_RPC,
  HUB_IMAGE_CLEANUP,
  getHubImageCleanup,
  runHubImageCleanup,
  setHubImageCleanupMode,
  type CleanupDeps,
} from "@/server/publish-hub/image-cleanup";

const P = (n: number) => `hub/${n.toString(16).padStart(32, "0")}.jpg`;
const ADMIN = "00000000-0000-4000-8000-00000000c1a1";
type Call = { fn: string; args: Record<string, unknown> };

function fake(opts: {
  mode?: unknown;
  modeError?: unknown;
  candidates?: { name: string; bytes: number }[];
  candError?: unknown;
  totals?: unknown;
  totalsError?: unknown;
  usedToday?: unknown;
  todayError?: unknown;
  /** DB 하루 몫 흉내(still_unused가 남은 몫만 돌려주고 예약, used_today는 예약 수). 여러 가짜가 같은 객체를 쓰면 겹친 실행. */
  quota?: { reserved: number };
  stillUnused?: (paths: string[]) => string[] | null;
  remove?: (paths: string[]) => Promise<string[] | null>;
  clock?: number[];
}) {
  const calls: Call[] = [];
  const removed: string[][] = [];
  let t = 0;
  const deps: CleanupDeps = {
    getClient: () => ({
      rpc: async (fn, args) => {
        calls.push({ fn, args });
        if (fn === CLEANUP_RPC.mode) return opts.modeError ? { data: null, error: opts.modeError } : { data: "mode" in opts ? opts.mode : "count", error: null };
        if (fn === CLEANUP_RPC.candidates) return opts.candError ? { data: null, error: opts.candError } : { data: opts.candidates ?? [], error: null };
        if (fn === CLEANUP_RPC.stillUnused && opts.quota) {
          const q = opts.quota;
          const got = (args.p_paths as string[]).slice(0, Math.max(0, HUB_IMAGE_CLEANUP.dailyMax - q.reserved));
          q.reserved += got.length;
          return { data: got, error: null };
        }
        if (fn === CLEANUP_RPC.usedToday && opts.quota && !opts.todayError) return { data: opts.quota.reserved, error: null };
        if (fn === CLEANUP_RPC.stillUnused) {
          const r = (opts.stillUnused ?? ((p) => p))(args.p_paths as string[]);
          return r === null ? { data: null, error: { code: "57014" } } : { data: r, error: null };
        }
        if (fn === CLEANUP_RPC.totals) {
          if (opts.totalsError) return { data: null, error: opts.totalsError };
          const c = opts.candidates ?? [];
          return { data: "totals" in opts ? opts.totals : [{ candidates: c.length, bytes: c.reduce((n, x) => n + x.bytes, 0) }], error: null };
        }
        if (fn === CLEANUP_RPC.usedToday) return opts.todayError ? { data: null, error: opts.todayError } : { data: "usedToday" in opts ? opts.usedToday : 0, error: null };
        if (fn === CLEANUP_RPC.record) return { data: true, error: null };
        return { data: null, error: { code: "x" } };
      },
    }),
    remove: async (paths) => {
      removed.push(paths);
      return opts.remove ? opts.remove(paths) : paths;
    },
    now: () => (opts.clock ? (opts.clock[Math.min(t++, opts.clock.length - 1)] ?? 0) : 0),
  };
  const record = () => calls.filter((c) => c.fn === CLEANUP_RPC.record).map((c) => c.args);
  return { deps, calls, removed, record };
}
const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ name: P(from + i), bytes: 10 }));

describe("runHubImageCleanup", () => {
  it("count(기본): 지우지 않고 전체 수·크기만 기록(500 상한 없음), 후보 목록·오늘 지운 수는 묻지 않음", async () => {
    const f = fake({ mode: "count", totals: [{ candidates: 1234, bytes: 98765 }] });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(r).toEqual({ ok: true, mode: "count", candidates: 1234, deleted: 0, failed: 0, skipped: 0, bytes: 98765, stopped: null, recorded: true });
    expect(f.removed).toEqual([]);
    expect(f.calls.map((c) => c.fn)).toEqual([CLEANUP_RPC.mode, CLEANUP_RPC.totals, CLEANUP_RPC.record]);
    expect(f.calls.find((c) => c.fn === CLEANUP_RPC.totals)!.args).toEqual({ p_min_age_seconds: 7 * 86400 });
    expect(f.record()).toEqual([{ p_mode: "count", p_candidates: 1234, p_deleted: 0, p_failed: 0, p_bytes: 98765 }]);
  });

  it("count: 전체 수 응답이 이상하면(음수·숫자 아님·빈 응답) failed, 함수 없으면 not_installed", async () => {
    for (const totals of [[{ candidates: -1, bytes: 0 }], [{ candidates: "x", bytes: 0 }], [], null]) {
      expect(await runHubImageCleanup(fake({ mode: "count", totals }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "failed" });
    }
    expect(await runHubImageCleanup(fake({ mode: "count", totalsError: { code: "PGRST202" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_installed" });
  });

  it("원문 판 정리(공통 원문): delete에서만, 하루 몫 확인 뒤 후보 묻기 전에 한 번(500개)", async () => {
    const f = fake({ mode: "delete", candidates: many(3), usedToday: 0 });
    await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    const fns = f.calls.map((c) => c.fn);
    expect(fns.filter((x) => x === CLEANUP_RPC.pruneVersions)).toHaveLength(1);
    expect(fns.indexOf(CLEANUP_RPC.usedToday)).toBeLessThan(fns.indexOf(CLEANUP_RPC.pruneVersions));
    expect(fns.indexOf(CLEANUP_RPC.pruneVersions)).toBeLessThan(fns.indexOf(CLEANUP_RPC.candidates));
    expect(f.calls.find((c) => c.fn === CLEANUP_RPC.pruneVersions)!.args).toEqual({ p_limit: 500 });
    // count·off는 아무것도 지우지 않으므로 원문 판도 정리하지 않는다. 하루 몫이 바닥났거나 못 읽어도 부르지 않는다.
    for (const o of [{ mode: "count" }, { mode: "off" }, { mode: "delete", usedToday: 500 }, { mode: "delete", todayError: { code: "57014" } }]) {
      const g = fake({ candidates: many(3), ...o });
      await runHubImageCleanup(g.deps, { deadlineAt: 1 });
      expect(g.calls.some((c) => c.fn === CLEANUP_RPC.pruneVersions)).toBe(false);
    }
  });

  it("원문 판 정리가 없거나 실패·던져도 사진 정리는 그대로 계속", async () => {
    for (const bad of [{ data: null, error: { code: "PGRST202" } }, { data: null, error: { code: "57014" } }, "throw"] as const) {
      const f = fake({ mode: "delete", candidates: many(3), usedToday: 0 });
      const inner = f.deps.getClient()!;
      f.deps.getClient = () => ({
        rpc: async (fn, args) => {
          if (fn !== CLEANUP_RPC.pruneVersions) return inner.rpc(fn, args);
          f.calls.push({ fn, args });
          if (bad === "throw") throw new Error("network");
          return bad;
        },
      });
      const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
      expect(r).toMatchObject({ ok: true, mode: "delete", candidates: 3, deleted: 3 });
    }
  });

  it("delete 하루 총량: 오늘 450개 지웠으면 50개만 요청하고 지움", async () => {
    const f = fake({ mode: "delete", candidates: many(620), usedToday: 450 });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(f.calls.find((c) => c.fn === CLEANUP_RPC.candidates)!.args).toEqual({ p_min_age_seconds: 7 * 86400, p_limit: 50 });
    expect(f.removed.map((b) => b.length)).toEqual([50]);
    expect(r).toMatchObject({ candidates: 50, deleted: 50 });
  });

  it("delete 하루 총량: 오늘 이미 500개(넘음 포함)면 후보도 안 묻고 지우지 않음, 기록은 남김", async () => {
    for (const usedToday of [500, 731]) {
      const f = fake({ mode: "delete", candidates: many(10), usedToday });
      const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
      expect(r).toEqual({ ok: true, mode: "delete", candidates: 0, deleted: 0, failed: 0, skipped: 0, bytes: 0, stopped: "daily_cap", recorded: true });
      expect(f.calls.some((c) => c.fn === CLEANUP_RPC.candidates)).toBe(false);
      expect(f.removed).toEqual([]);
    }
  });

  it("delete 하루 총량: 오늘 지운 수를 못 읽으면(오류·이상한 값) 지우지 않음", async () => {
    for (const o of [{ todayError: { code: "57014" } }, { usedToday: null }, { usedToday: -3 }, { usedToday: "9" }]) {
      const f = fake({ mode: "delete", candidates: many(10), ...o });
      expect(await runHubImageCleanup(f.deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "failed" });
      expect(f.removed).toEqual([]);
    }
    expect(await runHubImageCleanup(fake({ mode: "delete", todayError: { code: "42883" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_installed" });
  });

  it("off·모르는 모드: 후보도 안 묻고 기록도 안 함", async () => {
    for (const mode of ["off", "erase", null]) {
      const f = fake({ mode, candidates: many(3) });
      const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
      expect(r).toMatchObject({ ok: true, mode: "off", candidates: 0 });
      expect(f.calls.map((c) => c.fn)).toEqual([CLEANUP_RPC.mode]);
      expect(f.removed).toEqual([]);
    }
  });

  it("delete: 100개씩 다시 확인한 뒤 지움, 하루 500개 상한(후보가 더 와도)", async () => {
    const f = fake({ mode: "delete", candidates: many(620) });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(f.removed.map((b) => b.length)).toEqual([100, 100, 100, 100, 100]);
    expect(f.calls.filter((c) => c.fn === CLEANUP_RPC.stillUnused)).toHaveLength(5);
    expect(r).toMatchObject({ ok: true, mode: "delete", candidates: 500, deleted: 500, failed: 0, bytes: 5000 });
    expect(HUB_IMAGE_CLEANUP).toEqual({ minAgeSeconds: 604800, dailyMax: 500, batch: 100 });
  });

  it("겹친 실행(검수 재현): 오늘 450개 예약된 상태에서 두 실행이 함께 돌아도 합 50개만 지움", async () => {
    const quota = { reserved: 450 };
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let waiting = 0;
    // 두 실행이 모두 지우기 단계에 닿을 때까지 지우기 응답을 붙잡는다(검수와 같은 겹침).
    const slowRemove = async (paths: string[]) => {
      waiting += 1;
      if (waiting === 2) release();
      await Promise.race([gate, new Promise((r) => setTimeout(r, 200))]);
      return paths;
    };
    const a = fake({ mode: "delete", candidates: many(100, 1), quota, remove: slowRemove });
    const b = fake({ mode: "delete", candidates: many(100, 1001), quota, remove: slowRemove });
    const [ra, rb] = await Promise.all([runHubImageCleanup(a.deps, { deadlineAt: 1 }), runHubImageCleanup(b.deps, { deadlineAt: 1 })]);
    const total = a.removed.flat().length + b.removed.flat().length;
    expect(total).toBe(50);
    expect(quota.reserved).toBe(500);
    expect((ra as { deleted: number }).deleted + (rb as { deleted: number }).deleted).toBe(50);
    // 먼저 예약한 실행은 받은 만큼 다 지우고(멈춤 없음), 늦은 실행은 0개 받고 daily_cap으로 멈춤
    expect([ra, rb].map((r) => (r as { stopped: unknown }).stopped).sort()).toEqual(["daily_cap", null]);
  });

  it("지우는 도중 몫이 바닥나면 그 묶음 뒤 멈춤, 지우기가 실패한 묶음이어도 멈춤, 몫을 못 읽으면 멈춤", async () => {
    const quota = { reserved: 0 };
    const f = fake({ mode: "delete", candidates: many(300), quota });
    const base = f.deps.getClient()!;
    f.deps.getClient = () => ({
      rpc: async (fn, args) => {
        const r = await base.rpc(fn, args);
        if (fn === CLEANUP_RPC.candidates) quota.reserved = 380; // 후보를 고른 뒤 다른 실행이 먼저 예약함
        return r;
      },
    });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(f.removed.map((x) => x.length)).toEqual([100, 20]);
    expect(r).toMatchObject({ deleted: 120, stopped: "daily_cap" });
    const q2 = { reserved: 0 };
    const g = fake({ mode: "delete", candidates: many(300), quota: q2, remove: async () => null });
    const gBase = g.deps.getClient()!;
    g.deps.getClient = () => ({
      rpc: async (fn, args) => {
        const r = await gBase.rpc(fn, args);
        if (fn === CLEANUP_RPC.candidates) q2.reserved = 450;
        return r;
      },
    });
    const rg = await runHubImageCleanup(g.deps, { deadlineAt: 1 });
    expect(g.removed.map((x) => x.length)).toEqual([50]);
    expect(rg).toMatchObject({ deleted: 0, failed: 50, stopped: "daily_cap" });
    const h = fake({ mode: "delete", candidates: many(200), usedToday: 0, stillUnused: (p) => p.slice(0, 10) });
    // used_today 다시 읽기: 처음은 0, 묶음 뒤에는 숫자가 아닌 값 → 멈춤
    let n = 0;
    const inner = h.deps.getClient()!;
    h.deps.getClient = () => ({ rpc: async (fn, args) => (fn === CLEANUP_RPC.usedToday && n++ > 0 ? { data: null, error: null } : inner.rpc(fn, args)) });
    const rh = await runHubImageCleanup(h.deps, { deadlineAt: 1 });
    expect(h.removed.map((x) => x.length)).toEqual([10]);
    expect(rh).toMatchObject({ deleted: 10, stopped: "daily_cap" });
  });

  it("다시 확인에서 빠진(그 사이 다시 쓰인) 경로는 안 지움, 다시 확인이 실패하면 그 묶음은 통째로 안 지움", async () => {
    const f = fake({ mode: "delete", candidates: many(3), stillUnused: (p) => p.filter((x) => x !== P(2)) });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(f.removed).toEqual([[P(1), P(3)]]);
    expect(r).toMatchObject({ deleted: 2, skipped: 1, failed: 0 });
    const g = fake({ mode: "delete", candidates: many(3), stillUnused: () => null });
    expect(await runHubImageCleanup(g.deps, { deadlineAt: 1 })).toMatchObject({ deleted: 0, skipped: 3, failed: 0, recorded: true });
    expect(g.removed).toEqual([]);
  });

  it("후보 중 hub 모양이 아닌 이름은 버림(DB가 잘못 줘도 지우지 않음)", async () => {
    const f = fake({ mode: "delete", candidates: [{ name: "hub/../x.jpg", bytes: 1 }, { name: "library/a.jpg", bytes: 1 }, { name: P(7), bytes: 1 }] });
    await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(f.removed).toEqual([[P(7)]]);
  });

  it("지우기 실패·던짐은 실패 수로 세고 다음 묶음은 계속, 응답 이름이 버킷 안 이름이어도 맞춤", async () => {
    let n = 0;
    const f = fake({
      mode: "delete",
      candidates: many(250),
      remove: async (paths) => {
        n += 1;
        if (n === 1) return null;
        if (n === 2) throw new Error("storage down");
        return paths.map((p) => p.slice(4)).slice(0, 49); // 50개 중 49개만 지워짐
      },
    });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(f.removed.map((b) => b.length)).toEqual([100, 100, 50]);
    expect(r).toMatchObject({ candidates: 250, deleted: 49, failed: 201, bytes: 490, recorded: true });
  });

  it("시간 예산이 지나면 남은 묶음은 다음 날로(기록은 남김)", async () => {
    // 시계: 원문 판 정리 앞, 후보 묻기 앞, 묶음 1, 묶음 2는 마감 전, 묶음 3 앞에서 마감.
    const f = fake({ mode: "delete", candidates: many(300), clock: [0, 0, 0, 0, 999] });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 500 });
    expect(f.removed).toHaveLength(2);
    expect(r).toMatchObject({ deleted: 200, stopped: "time", recorded: true });
  });

  it("마감 경계: 원문 판 정리 앞에서 마감과 같거나 지났으면 정리, 후보, 지우기를 시작하지 않고 time으로 기록", async () => {
    for (const at of [500, 501, 9999]) {
      const f = fake({ mode: "delete", candidates: many(3), usedToday: 0, clock: [at] });
      const r = await runHubImageCleanup(f.deps, { deadlineAt: 500 });
      expect(r).toEqual({ ok: true, mode: "delete", candidates: 0, deleted: 0, failed: 0, skipped: 0, bytes: 0, stopped: "time", recorded: true });
      expect(f.calls.map((c) => c.fn)).toEqual([CLEANUP_RPC.mode, CLEANUP_RPC.usedToday, CLEANUP_RPC.record]);
      expect(f.removed).toEqual([]);
      expect(f.record()).toEqual([{ p_mode: "delete", p_candidates: 0, p_deleted: 0, p_failed: 0, p_bytes: 0 }]);
    }
  });

  it("마감 경계: 마감 직전(1 앞)이면 평소대로 정리하고 지움", async () => {
    const f = fake({ mode: "delete", candidates: many(3), usedToday: 0, clock: [499] });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 500 });
    expect(r).toMatchObject({ ok: true, candidates: 3, deleted: 3, stopped: null });
    expect(f.calls.map((c) => c.fn)).toEqual([CLEANUP_RPC.mode, CLEANUP_RPC.usedToday, CLEANUP_RPC.pruneVersions, CLEANUP_RPC.candidates, CLEANUP_RPC.stillUnused, CLEANUP_RPC.record]);
  });

  it("마감 경계: 원문 판 정리를 하는 사이 마감이 되면(성공·실패 모두) 후보를 묻지 않고 time으로 기록", async () => {
    for (const prune of ["ok", "error"] as const) {
      const f = fake({ mode: "delete", candidates: many(3), usedToday: 0, clock: [0, 500] });
      if (prune === "ok") {
        const inner = f.deps.getClient()!;
        f.deps.getClient = () => ({ rpc: async (fn, args) => (fn === CLEANUP_RPC.pruneVersions ? (f.calls.push({ fn, args }), { data: 7, error: null }) : inner.rpc(fn, args)) });
      }
      const r = await runHubImageCleanup(f.deps, { deadlineAt: 500 });
      expect(r).toMatchObject({ ok: true, candidates: 0, deleted: 0, stopped: "time", recorded: true });
      expect(f.calls.map((c) => c.fn)).toEqual([CLEANUP_RPC.mode, CLEANUP_RPC.usedToday, CLEANUP_RPC.pruneVersions, CLEANUP_RPC.record]);
      expect(f.removed).toEqual([]);
    }
  });

  it("마감이 지나도 off, count, 하루 몫 바닥, 몫 못 읽음의 결과는 그대로(시간 판정 전에 끝남)", async () => {
    const late = { clock: [9999] };
    expect(await runHubImageCleanup(fake({ mode: "off", ...late }).deps, { deadlineAt: 1 })).toMatchObject({ ok: true, mode: "off", stopped: null });
    const cnt = fake({ mode: "count", totals: [{ candidates: 4, bytes: 40 }], ...late });
    expect(await runHubImageCleanup(cnt.deps, { deadlineAt: 1 })).toMatchObject({ ok: true, mode: "count", candidates: 4, bytes: 40, stopped: null });
    expect(await runHubImageCleanup(fake({ mode: "delete", usedToday: 500, ...late }).deps, { deadlineAt: 1 })).toMatchObject({ ok: true, stopped: "daily_cap" });
    expect(await runHubImageCleanup(fake({ mode: "delete", todayError: { code: "57014" }, ...late }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "failed" });
  });

  it("함수가 없으면 not_installed(migration 적용 전), 다른 오류는 failed, 클라이언트 없으면 not_configured — 던지지 않음", async () => {
    expect(await runHubImageCleanup(fake({ modeError: { code: "PGRST202" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_installed" });
    expect(await runHubImageCleanup(fake({ modeError: { code: "42883" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_installed" });
    expect(await runHubImageCleanup(fake({ mode: "delete", candError: { code: "57014" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "failed" });
    const throwing: CleanupDeps = { getClient: () => ({ rpc: () => Promise.reject(new Error("net")) }), remove: async () => [], now: () => 0 };
    await expect(runHubImageCleanup(throwing, { deadlineAt: 1 })).resolves.toEqual({ ok: false, code: "failed" });
    expect(await runHubImageCleanup({ getClient: () => null, remove: async () => [], now: () => 0 }, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_configured" });
  });
});

describe("관리자 설정", () => {
  const client = (data: unknown, error: unknown = null) => {
    const calls: Call[] = [];
    return { calls, deps: { getClient: () => ({ rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), { data, error }) }) } };
  };

  it("바꾸기: 모르는 모드·판 번호·actor 모양은 DB 전에 거절, 맞으면 DB 결과, DB 거절(42501)은 DENIED, CONFLICT는 그대로", async () => {
    const c = client({ ok: true, mode: "delete", version: 2 });
    expect(await setHubImageCleanupMode(c.deps, { actorId: ADMIN, mode: "erase", expectedVersion: 1 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await setHubImageCleanupMode(c.deps, { actorId: ADMIN, mode: "delete", expectedVersion: 0 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await setHubImageCleanupMode(c.deps, { actorId: "x", mode: "delete", expectedVersion: 1 })).toMatchObject({ ok: false, code: "DENIED" });
    expect(c.calls).toEqual([]);
    expect(await setHubImageCleanupMode(c.deps, { actorId: ADMIN, mode: "delete", expectedVersion: 1 })).toEqual({ ok: true, data: { mode: "delete", version: 2 } });
    expect(c.calls).toEqual([{ fn: CLEANUP_RPC.set, args: { p_actor_id: ADMIN, p_mode: "delete", p_expected_version: 1 } }]);
    expect(await setHubImageCleanupMode(client(null, { code: "42501" }).deps, { actorId: ADMIN, mode: "off", expectedVersion: 1 })).toMatchObject({ ok: false, code: "DENIED" });
    expect(await setHubImageCleanupMode(client({ ok: false, code: "CONFLICT", message: "먼저 바꿈" }).deps, { actorId: ADMIN, mode: "off", expectedVersion: 1 })).toEqual({ ok: false, code: "CONFLICT", message: "먼저 바꿈" });
    expect(await setHubImageCleanupMode(client(null, { code: "P0001" }).deps, { actorId: ADMIN, mode: "off", expectedVersion: 1 })).toMatchObject({ ok: false, code: "FAILED" });
  });

  it("보기: 모드·판·마지막 실행(숫자만)", async () => {
    const c = client({ ok: true, mode: "count", version: 3, updated_at: "2026-12-10T00:00:00Z", last_run: { at: "2026-12-10T19:00:00Z", mode: "count", candidates: 4, deleted: 0, failed: 0, bytes: 40 } });
    expect(await getHubImageCleanup(c.deps, { actorId: ADMIN })).toEqual({
      ok: true,
      data: { mode: "count", version: 3, updatedAt: "2026-12-10T00:00:00Z", lastRun: { at: "2026-12-10T19:00:00Z", mode: "count", candidates: 4, deleted: 0, failed: 0, bytes: 40 } },
    });
    expect(await getHubImageCleanup(client({ ok: true, mode: "count", version: 1, last_run: null }).deps, { actorId: ADMIN })).toMatchObject({ ok: true, data: { lastRun: null } });
  });
});

// ---------------------------------------------------------------- 매일 정리 cron 단계
const state = vi.hoisted(() => ({
  library: (async () => ({ ok: true })) as () => Promise<unknown>,
  hub: (async () => ({ ok: true })) as (o: { deadlineAt: number }) => Promise<unknown>,
  order: [] as string[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/library/service", () => ({
  purgeExpiredLibraryItems: async () => {
    state.order.push("library");
    return state.library();
  },
}));
vi.mock("@/server/publish-hub/images-service", () => ({
  cleanupHubImages: async (o: { deadlineAt: number }) => {
    state.order.push("hub");
    return state.hub(o);
  },
}));

describe("매일 정리 cron(자료실 → 허브 사진)", () => {
  const SECRET = "test-cron-secret-value";
  const req = (auth: string | null) =>
    ({ headers: new Headers(auth === null ? {} : { authorization: auth }) }) as unknown as import("next/server").NextRequest;
  let route: typeof import("@/app/api/admin/library/cron/purge/route");
  beforeEach(async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    state.order = [];
    state.library = async () => ({ ok: true, purged: 1 });
    state.hub = async () => ({ ok: true, mode: "count", candidates: 2 });
    route = await import("@/app/api/admin/library/cron/purge/route");
  }, 60_000);

  it("비밀값이 틀리면 401, 아무 단계도 안 돎", async () => {
    expect((await route.GET(req("Bearer wrong"))).status).toBe(401);
    expect((await route.GET(req(null))).status).toBe(401);
    expect(state.order).toEqual([]);
  });

  it("둘 다 끝나면 200, 순서는 자료실 → 허브 사진, 단계별 결과", async () => {
    const res = await route.GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(state.order).toEqual(["library", "hub"]);
    expect(await res.json()).toEqual({
      ok: true,
      steps: { library: { ok: true, status: "done", result: { ok: true, purged: 1 } }, hubImages: { ok: true, status: "done", result: { ok: true, mode: "count", candidates: 2 } } },
    });
  });

  it("자료실이 던져도 허브 사진 정리는 돎(500), 허브가 실패해도 자료실 결과는 남음(500)", async () => {
    state.library = async () => {
      throw new Error("db down");
    };
    let res = await route.POST(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect(state.order).toEqual(["library", "hub"]);
    expect((await res.json()).steps).toMatchObject({ library: { ok: false, status: "failed" }, hubImages: { ok: true, status: "done" } });
    state.order = [];
    state.library = async () => ({ ok: true });
    state.hub = async () => ({ ok: false, code: "failed" });
    res = await route.POST(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect((await res.json()).steps).toMatchObject({ library: { ok: true, status: "done" }, hubImages: { ok: false, status: "failed", result: { code: "failed" } } });
  });

  it("준비 전(not_ready·not_installed·not_configured)은 건너뜀으로 200", async () => {
    state.library = async () => ({ ok: false, code: "not_ready" });
    state.hub = async () => ({ ok: false, code: "not_installed" });
    const res = await route.GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect((await res.json()).steps).toMatchObject({ library: { status: "skipped" }, hubImages: { status: "skipped" } });
  });

  it("시간 예산: 허브 정리에 250초 뒤 마감을 넘기고, 자료실이 예산을 다 쓰면 허브는 건너뜀", async () => {
    let got = 0;
    const t0 = Date.now();
    state.hub = async (o) => ((got = o.deadlineAt), { ok: true });
    await route.GET(req(`Bearer ${SECRET}`));
    expect(got - t0).toBeGreaterThanOrEqual(249_000);
    expect(got - t0).toBeLessThanOrEqual(251_000);
    const real = Date.now;
    state.library = async () => {
      const base = real();
      Date.now = () => base + 260_000;
      return { ok: true };
    };
    state.order = [];
    try {
      const res = await route.GET(req(`Bearer ${SECRET}`));
      expect(state.order).toEqual(["library"]);
      expect((await res.json()).steps.hubImages).toEqual({ ok: true, status: "skipped", result: { reason: "time" } });
    } finally {
      Date.now = real;
    }
  });
});
