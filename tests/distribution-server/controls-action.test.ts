/**
 * 게시 스위치 서버 액션·읽기(D2-d 전용 화면 연결, CC-BACKEND-01 2026-12-01).
 * actor·service client는 가짜. RPC는 기록만 하는 대역이며 실제 DB·외부 호출 없음.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];
let rpcResult: { data: unknown; error: unknown } = { data: null, error: null };
let actorOk = true;
const revalidated: string[] = [];

vi.mock("@/server/distribution/actor", () => ({
  requireDistributionActor: async () => (actorOk ? { ok: true, actorId: ADMIN } : { ok: false, reason: "forbidden" }),
}));
vi.mock("@/server/distribution/blog/service", () => ({
  getServiceRpcClient: () => ({
    rpc: async (fn: string, params: Record<string, unknown>) => {
      calls.push({ fn, params });
      return rpcResult;
    },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidated.push(p) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));

const { setLiveControlAction } = await import("@/app/admin/distribution/controls/actions");
const { readLiveControls, summarizeLiveControls } = await import("@/server/distribution/runtime-controls-view");
const { INITIAL_FORM_STATE } = await import("@/server/distribution/write-notice");

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const OK_FORM = { scope: "threads", enabled: "on", expectedVersion: "3", reason: "테스트 계정 확인 뒤 켬", confirmLiveControl: "on" };

beforeEach(() => {
  calls.length = 0;
  revalidated.length = 0;
  actorOk = true;
  rpcResult = { data: null, error: null };
});

describe("setLiveControlAction", () => {
  it("성공(바뀜): RPC 1회·인자 정확, 두 경로 갱신, changed=1로 이동", async () => {
    rpcResult = { data: { scope: "threads", live_enabled: true, version: 4, changed: true }, error: null };
    await expect(setLiveControlAction(INITIAL_FORM_STATE, fd(OK_FORM))).rejects.toThrow("REDIRECT /admin/distribution/controls?notice=saved&changed=1");
    expect(calls).toEqual([{ fn: "distribution_set_live_control", params: { p_actor_id: ADMIN, p_scope: "threads", p_enabled: true, p_expected_version: 3, p_reason: "테스트 계정 확인 뒤 켬" } }]);
    expect(revalidated).toEqual(["/admin/distribution/controls", "/admin/distribution"]);
  });

  it("같은 상태 재요청은 changed=0", async () => {
    rpcResult = { data: { scope: "threads", live_enabled: true, version: 3, changed: false }, error: null };
    await expect(setLiveControlAction(INITIAL_FORM_STATE, fd(OK_FORM))).rejects.toThrow("changed=0");
  });

  it("확인 칸 없음·사유 없음·버전 없음·모르는 scope는 RPC 없이 invalid, 이동 없음", async () => {
    for (const bad of [
      { ...OK_FORM, confirmLiveControl: "" },
      { ...OK_FORM, reason: "   " },
      { ...OK_FORM, expectedVersion: "" },
      { ...OK_FORM, scope: "facebook" },
      { ...OK_FORM, enabled: "true" },
    ]) {
      const s = await setLiveControlAction(INITIAL_FORM_STATE, fd(bad));
      expect(s.notice).not.toBeNull();
      expect(s.fields.length).toBeGreaterThan(0);
    }
    expect(calls).toEqual([]);
    expect(revalidated).toEqual([]);
  });

  it("관리자가 아니면 RPC 없이 거절", async () => {
    actorOk = false;
    const s = await setLiveControlAction(INITIAL_FORM_STATE, fd(OK_FORM));
    expect(s.notice).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it("버전 충돌(40001 VERSION_CONFLICT)은 이동 없이 안내 상태", async () => {
    rpcResult = { data: null, error: { code: "40001", message: "VERSION_CONFLICT: control changed" } };
    const s = await setLiveControlAction(INITIAL_FORM_STATE, fd(OK_FORM));
    expect(s.notice).not.toBeNull();
    expect(s.seq).toBe(1);
    expect(revalidated).toEqual([]);
  });
});

describe("readLiveControls / summarizeLiveControls", () => {
  const rows = [
    { scope: "blog", live_enabled: false, version: 1, reason: "initial: closed", updated_by: null, updated_at: "2026-12-01T00:00:00Z" },
    { scope: "global", live_enabled: true, version: 2, reason: "켬", updated_by: ADMIN, updated_at: "2026-12-01T00:00:00Z" },
    { scope: "instagram", live_enabled: false, version: 1, reason: "initial: closed", updated_by: null, updated_at: "2026-12-01T00:00:00Z" },
    { scope: "threads", live_enabled: true, version: 2, reason: "켬", updated_by: ADMIN, updated_at: "2026-12-01T00:00:00Z" },
  ];
  it("읽기: 관리자 actor로 get RPC 1회, 4행", async () => {
    rpcResult = { data: rows, error: null };
    const r = await readLiveControls();
    expect(calls).toEqual([{ fn: "distribution_get_live_controls", params: { p_actor_id: ADMIN } }]);
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.data.map((c) => c.scope)).toEqual(["blog", "global", "instagram", "threads"]);
  });
  it("요약: 실제 게시는 전체 AND 채널, 블로그 제외, 읽기 실패는 null(꺼짐으로 단정하지 않음)", async () => {
    rpcResult = { data: rows, error: null };
    const r = await readLiveControls();
    expect(summarizeLiveControls(r.status === "ok" ? r.data : null)).toEqual({ global: true, threads: true, instagram: false, threadsOpen: true, instagramOpen: false });
    expect(summarizeLiveControls(null)).toBeNull();
    const globalOff = rows.map((x) => (x.scope === "global" ? { ...x, live_enabled: false } : x));
    rpcResult = { data: globalOff, error: null };
    const r2 = await readLiveControls();
    expect(summarizeLiveControls(r2.status === "ok" ? r2.data : null)).toMatchObject({ threads: true, threadsOpen: false });
  });
  it("요약: 전체·Threads·Instagram 중 한 행이라도 없으면 null(꺼짐으로 단정하지 않음), 블로그 행만 없으면 영향 없음", async () => {
    for (const missing of ["global", "threads", "instagram"]) {
      rpcResult = { data: rows.filter((x) => x.scope !== missing), error: null };
      const r = await readLiveControls();
      expect(r.status, missing).toBe("ok");
      expect(summarizeLiveControls(r.status === "ok" ? r.data : null), missing).toBeNull();
    }
    rpcResult = { data: rows.filter((x) => x.scope !== "blog"), error: null };
    const r = await readLiveControls();
    expect(summarizeLiveControls(r.status === "ok" ? r.data : null)).toEqual({ global: true, threads: true, instagram: false, threadsOpen: true, instagramOpen: false });
    expect(summarizeLiveControls([])).toBeNull();
  });
  it("관리자 아님·RPC 오류는 ok가 아니다", async () => {
    actorOk = false;
    expect((await readLiveControls()).status).not.toBe("ok");
    actorOk = true;
    rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    expect((await readLiveControls()).status).not.toBe("ok");
  });
});
