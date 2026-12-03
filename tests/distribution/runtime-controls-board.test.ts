import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPublishSwitchBoard, HELD_COUNT_LIMIT, type BoardDeps } from "@/server/distribution/runtime-controls-board-core";
import type { LiveControl } from "@/server/distribution/runtime-controls";

const control = (scope: LiveControl["scope"], on: boolean, version = 2): LiveControl => ({
  scope,
  liveEnabled: on,
  version,
  reason: `${scope} 사유`,
  updatedBy: null,
  updatedAt: "2026-12-04T00:00:00Z",
});
const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);

let deps: BoardDeps;
let controls: LiveControl[];
let appOn: boolean;
let storage: boolean;

beforeEach(() => {
  controls = [control("global", true), control("blog", false), control("threads", true), control("instagram", false)];
  appOn = true;
  storage = true;
  deps = {
    resolveActor: async () => ({ ok: true, actorId: "a" }) as never,
    readControls: async () => ({ status: "ok", data: controls }),
    threadsAppSwitchOn: () => appOn,
    storageReady: () => storage,
    readHeldIds: vi.fn(async (channel: "threads" | "instagram") => ({ status: "ok" as const, data: channel === "threads" ? ids(3) : [] })),
  };
});

describe("게시 스위치 화면 상태", () => {
  it("모두 켜져 있으면 Threads 열림, 행 네 개, 멈춘 작업 수, 인스타 닫힘(실게시 없음), 블로그 수동", async () => {
    const b = await getPublishSwitchBoard(deps);
    expect(b).toEqual({
      status: "ok",
      rows: {
        global: { scope: "global", dbOn: true, version: 2, reason: "global 사유", updatedAt: "2026-12-04T00:00:00Z" },
        blog: { scope: "blog", dbOn: false, version: 2, reason: "blog 사유", updatedAt: "2026-12-04T00:00:00Z" },
        threads: { scope: "threads", dbOn: true, version: 2, reason: "threads 사유", updatedAt: "2026-12-04T00:00:00Z" },
        instagram: { scope: "instagram", dbOn: false, version: 2, reason: "instagram 사유", updatedAt: "2026-12-04T00:00:00Z" },
      },
      threads: { open: true, off: [], heldJobs: { count: 3, more: false } },
      instagram: { open: false, liveBuilt: false, heldJobs: { count: 0, more: false } },
      blog: { manualOnly: true },
    });
    expect(deps.readHeldIds).toHaveBeenCalledWith("threads", HELD_COUNT_LIMIT + 1);
  });

  it("DB 스위치가 켜져 있어도 앱 스위치·저장소가 꺼져 있으면 닫힘과 이유(착시 방지)", async () => {
    appOn = false;
    storage = false;
    expect(await getPublishSwitchBoard(deps)).toMatchObject({ threads: { open: false, off: ["app_switch", "storage"] } });
  });

  it("DB 전역·threads 꺼짐은 이유 순서대로", async () => {
    controls = [control("global", false), control("threads", false), control("instagram", true), control("blog", true)];
    expect(await getPublishSwitchBoard(deps)).toMatchObject({ threads: { open: false, off: ["global_switch", "threads_switch"] }, instagram: { open: false } });
  });

  it("전역이나 threads 행이 없으면 확인 불가(null), 열림으로 보이지 않음", async () => {
    controls = [control("global", true)];
    const b = await getPublishSwitchBoard(deps);
    expect(b).toMatchObject({ threads: { open: null, off: [] } });
    expect(b.status === "ok" && b.rows.threads).toBeNull();
    controls = [];
    expect(await getPublishSwitchBoard(deps)).toMatchObject({ threads: { open: null } });
  });

  it("행이 없어도 다른 이유로 닫혀 있으면 닫힘", async () => {
    controls = [];
    appOn = false;
    expect(await getPublishSwitchBoard(deps)).toMatchObject({ threads: { open: false, off: ["app_switch"] } });
  });

  it("멈춘 작업 100건까지 세고 넘으면 more, 읽기 실패·예외는 확인 불가(null)", async () => {
    deps.readHeldIds = async (channel) => (channel === "threads" ? { status: "ok", data: ids(HELD_COUNT_LIMIT + 1) } : { status: "ok", data: ids(HELD_COUNT_LIMIT) });
    expect(await getPublishSwitchBoard(deps)).toMatchObject({ threads: { heldJobs: { count: 100, more: true } }, instagram: { heldJobs: { count: 100, more: false } } });
    deps.readHeldIds = async (channel) => {
      if (channel === "threads") return { status: "error" };
      throw new Error("x");
    };
    expect(await getPublishSwitchBoard(deps)).toMatchObject({ status: "ok", threads: { heldJobs: null }, instagram: { heldJobs: null } });
  });

  it("비관리자·스위치 읽기 거절은 denied, 스위치 읽기 오류·예외는 error", async () => {
    expect(await getPublishSwitchBoard({ ...deps, resolveActor: async () => ({ ok: false, reason: "not_admin" }) as never })).toEqual({ status: "denied" });
    expect(await getPublishSwitchBoard({ ...deps, readControls: async () => ({ status: "denied", reason: "not_admin" }) as never })).toEqual({ status: "denied" });
    expect(await getPublishSwitchBoard({ ...deps, readControls: async () => ({ status: "not_ready" }) })).toEqual({ status: "error" });
    expect(await getPublishSwitchBoard({ ...deps, readControls: async () => { throw new Error("x"); } })).toEqual({ status: "error" });
  });

  it("비관리자면 스위치·작업을 읽지 않는다", async () => {
    const readControls = vi.fn();
    const readHeldIds = vi.fn();
    await getPublishSwitchBoard({ ...deps, resolveActor: async () => ({ ok: false, reason: "x" }) as never, readControls, readHeldIds });
    expect(readControls).not.toHaveBeenCalled();
    expect(readHeldIds).not.toHaveBeenCalled();
  });
});
