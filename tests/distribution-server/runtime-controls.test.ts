/**
 * LIVE-GATE D2-a — 운영 스위치 서버 경로(setLiveControl / getLiveControls) 단위 시험.
 * 입력 형식·RPC 이름·인자·actor 출처·응답 해석·DB 오류 대응만 본다. 최종 판단은 DB(runtime-controls.pglite.test.ts).
 */
import { describe, expect, it, vi } from "vitest";
import type { ActorResult } from "@/server/distribution/actor-core";
import {
  getLiveControls,
  parseLiveControls,
  parseSetLiveControlResult,
  RUNTIME_CONTROL_RPC,
  setLiveControl,
} from "@/server/distribution/runtime-controls";
import type { RpcClient, RpcResponse } from "@/server/distribution/write-runner";

const ACTOR = "00000000-0000-4000-8000-00000000000a";
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const base = { scope: "threads", enabled: "on", expectedVersion: "1", reason: "테스트 계정 게시 시험", confirmLiveControl: "on" };
const OK = { scope: "threads", live_enabled: true, version: 2, changed: true };

function client(resp: RpcResponse = { data: OK, error: null }) {
  const rpc = vi.fn<RpcClient["rpc"]>(async () => resp);
  return { rpc, c: { rpc } as RpcClient };
}
const deps = (c: RpcClient | null, actor: ActorResult = { ok: true, actorId: ACTOR }) => ({ resolveActor: async () => actor, getClient: () => c });

describe("setLiveControl", () => {
  it("RPC 이름과 인자(SQL 시그니처 1:1), 사유 앞뒤 공백 제거", async () => {
    expect(RUNTIME_CONTROL_RPC).toEqual({ set: "distribution_set_live_control", get: "distribution_get_live_controls" });
    const { rpc, c } = client();
    const out = await setLiveControl(deps(c), form({ ...base, reason: "  테스트 계정 게시 시험  " }));
    expect(out).toEqual({ status: "ok", data: { scope: "threads", liveEnabled: true, version: 2, changed: true } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("distribution_set_live_control", {
      p_actor_id: ACTOR, p_scope: "threads", p_enabled: true, p_expected_version: 1, p_reason: "테스트 계정 게시 시험",
    });
  });

  it("enabled=off는 false로 보낸다, 같은 상태 응답(changed:false)도 ok", async () => {
    const { rpc, c } = client({ data: { scope: "global", live_enabled: false, version: 1, changed: false }, error: null });
    const out = await setLiveControl(deps(c), form({ ...base, scope: "global", enabled: "off" }));
    expect(out).toEqual({ status: "ok", data: { scope: "global", liveEnabled: false, version: 1, changed: false } });
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_scope: "global", p_enabled: false });
  });

  it("actor는 세션에서만 온다", async () => {
    const { rpc, c } = client();
    await setLiveControl(deps(c), form({ ...base, actorId: "33333333-3333-4333-8333-333333333333", p_actor_id: "x" }));
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_actor_id: ACTOR });
  });

  it.each([
    ["없는 범위", { scope: "facebook" }, "scope"],
    ["범위 대문자", { scope: "Threads" }, "scope"],
    ["켜기 값 true", { enabled: "true" }, "enabled"],
    ["켜기 값 없음", { enabled: "" }, "enabled"],
    ["버전 없음", { expectedVersion: "" }, "expectedVersion"],
    ["사유 공백", { reason: "   " }, "reason"],
    ["사유 501자", { reason: "가".repeat(501) }, "reason"],
    ["확인 없음", { confirmLiveControl: "" }, "confirmLiveControl"],
  ])("%s → invalid, RPC 0회", async (_n, patch, field) => {
    const { rpc, c } = client();
    const out = await setLiveControl(deps(c), form({ ...base, ...(patch as Record<string, string>) }));
    expect(out.status === "invalid" && out.errors.map((e) => e.field)).toContain(field);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("사유 500자는 받는다", async () => {
    const { rpc, c } = client();
    expect((await setLiveControl(deps(c), form({ ...base, reason: "가".repeat(500) }))).status).toBe("ok");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("세션 거부면 RPC 0회, 키 없음이면 not_ready", async () => {
    const { rpc, c } = client();
    expect((await setLiveControl(deps(c, { ok: false, reason: "forbidden" }), form(base))).status).toBe("denied");
    expect(rpc).not.toHaveBeenCalled();
    expect((await setLiveControl(deps(null), form(base))).status).toBe("not_ready");
  });

  it.each([
    [{ code: "40001", message: "VERSION_CONFLICT: runtime control version changed" }, "conflict_version"],
    [{ code: "42501", message: "actor is not an approved distribution admin" }, "forbidden"],
    [{ code: "22023", message: "unknown runtime control scope" }, "invalid_input"],
  ])("DB 오류 %j → %s", async (error, code) => {
    const { c } = client({ data: null, error });
    const out = await setLiveControl(deps(c), form(base));
    expect(out.status === "db_error" && out.error.code).toBe(code);
  });

  it.each([null, {}, { ...OK, scope: "x" }, { ...OK, version: 0 }, { ...OK, changed: "yes" }])("응답 형식 오류 %j → bad_response", async (data) => {
    const { c } = client({ data, error: null });
    expect((await setLiveControl(deps(c), form(base))).status).toBe("bad_response");
  });

  it("응답 유실은 unavailable, 자동 재전송 없음", async () => {
    const rpc = vi.fn<RpcClient["rpc"]>(async () => {
      throw new Error("network");
    });
    const out = await setLiveControl(deps({ rpc } as RpcClient), form(base));
    expect(out).toEqual({ status: "db_error", error: { code: "unavailable", token: null, sqlstate: null } });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("getLiveControls / 해석", () => {
  const ROW = { scope: "global", live_enabled: false, version: 1, reason: "initial: closed", updated_by: null, updated_at: "2026-12-01T00:00:00Z" };
  it("관리자 읽기 RPC를 actor만 넣어 부르고 행을 해석한다", async () => {
    const { rpc, c } = client({ data: [ROW], error: null });
    const out = await getLiveControls(deps(c));
    expect(out).toEqual({ status: "ok", data: [{ scope: "global", liveEnabled: false, version: 1, reason: "initial: closed", updatedBy: null, updatedAt: "2026-12-01T00:00:00Z" }] });
    expect(rpc).toHaveBeenCalledWith("distribution_get_live_controls", { p_actor_id: ACTOR });
  });
  it("행 하나라도 형식이 틀리면 전체 null(부분 표시 없음)", () => {
    expect(parseLiveControls([ROW, { ...ROW, scope: "x" }])).toBeNull();
    expect(parseLiveControls([{ ...ROW, updated_by: 3 }])).toBeNull();
    expect(parseLiveControls({})).toBeNull();
    expect(parseLiveControls([])).toEqual([]);
    expect(parseSetLiveControlResult(OK)).toEqual({ scope: "threads", liveEnabled: true, version: 2, changed: true });
  });
});
