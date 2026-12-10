/**
 * 허브 사진 정리(순수) + 매일 정리 cron 단계. 가짜 자료만.
 * count면 지우지 않음·100개씩·하루 500 상한·다시 확인에서 빠진 경로는 안 지움·시간 예산·함수 없음은 not_installed·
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
        if (fn === CLEANUP_RPC.stillUnused) {
          const r = (opts.stillUnused ?? ((p) => p))(args.p_paths as string[]);
          return r === null ? { data: null, error: { code: "57014" } } : { data: r, error: null };
        }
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
  it("count(기본): 지우지 않고 후보 수·크기만 기록, 후보는 7일·500개로 요청", async () => {
    const f = fake({ mode: "count", candidates: [{ name: P(1), bytes: 100 }, { name: P(2), bytes: 50 }] });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 1 });
    expect(r).toEqual({ ok: true, mode: "count", candidates: 2, deleted: 0, failed: 0, skipped: 0, bytes: 150, stopped: null, recorded: true });
    expect(f.removed).toEqual([]);
    expect(f.calls.some((c) => c.fn === CLEANUP_RPC.stillUnused)).toBe(false);
    expect(f.calls.find((c) => c.fn === CLEANUP_RPC.candidates)!.args).toEqual({ p_min_age_seconds: 7 * 86400, p_limit: 500 });
    expect(f.record()).toEqual([{ p_mode: "count", p_candidates: 2, p_deleted: 0, p_failed: 0, p_bytes: 150 }]);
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
    const f = fake({ mode: "delete", candidates: many(300), clock: [0, 0, 999] });
    const r = await runHubImageCleanup(f.deps, { deadlineAt: 500 });
    expect(f.removed).toHaveLength(2);
    expect(r).toMatchObject({ deleted: 200, stopped: "time", recorded: true });
  });

  it("함수가 없으면 not_installed(migration 적용 전), 다른 오류는 failed, 클라이언트 없으면 not_configured — 던지지 않음", async () => {
    expect(await runHubImageCleanup(fake({ modeError: { code: "PGRST202" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_installed" });
    expect(await runHubImageCleanup(fake({ modeError: { code: "42883" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "not_installed" });
    expect(await runHubImageCleanup(fake({ candError: { code: "57014" } }).deps, { deadlineAt: 1 })).toEqual({ ok: false, code: "failed" });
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
