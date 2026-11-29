import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/server/dev-docs/store";

const state: { access: unknown } = { access: null };
vi.mock("server-only", () => ({}));
vi.mock("@/server/dev-docs/access", () => ({ getDevDocsAccess: vi.fn(async () => state.access) }));

const { GET } = await import("@/app/api/admin/dev-docs/[[...path]]/route");
const call = (path: string[]) => GET(new Request("http://local/api/admin/dev-docs"), { params: Promise.resolve({ path }) });

describe("개발 문서 관리 API 접근", () => {
  beforeEach(() => {
    state.access = null;
  });
  it.each([
    ["unauthenticated", 401],
    ["forbidden", 403],
    ["not_approved", 403],
    ["not_member", 403],
    ["auth_not_configured", 503],
  ])("거부(%s)는 %i이고 자료를 내보내지 않는다", async (reason, status) => {
    state.access = { kind: "denied", reason, store: null, local: false };
    for (const p of [[], ["tasks"], ["requests", "REQ-1"], ["guidelines", "agents"]]) {
      const res = await call(p);
      expect(res.status).toBe(status);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      const body = await res.json();
      expect(Object.keys(body)).toEqual(["error"]);
    }
  });
  it("원본 오류는 503 source_unavailable(빈 목록과 구분)", async () => {
    state.access = { kind: "source_error", message: "연결 실패", actor: "a1", store: null, local: false };
    const res = await call(["tasks"]);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("source_unavailable");
  });
  it("허용되면 구성원 프로젝트 자료만 돌려준다", async () => {
    const store = new MemoryStore();
    const project = { id: "vibe", name: "VIBE", roles: [], programs: [], memberIds: ["a1"] };
    state.access = { kind: "ok", project, projects: [project], actor: "a1", store, local: false };
    const res = await call(["tasks"]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tasks: [] });
    expect((await call(["requests", "없음"])).status).toBe(404);
  });
});
