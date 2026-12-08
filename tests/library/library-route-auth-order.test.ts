/**
 * 자료실 keep·pick 주소: 본문·대상이 잘못돼도 권한 검사(403)를 먼저(Tester 운영 대조 관찰, Claude-master msg_8ea3ffeaab64).
 * 서비스는 진짜 core(gate 먼저)를 쓰지 않고 흉내 — 여기서는 "주소가 서비스에 먼저 넘기는지"만 본다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ result: { ok: false, code: "denied" } as Record<string, unknown>, calls: [] as unknown[] }));
vi.mock("@/server/library/service", () => ({
  keepKitImageInLibrary: async (input: unknown) => (h.calls.push(["keep", input]), h.result),
  copyLibraryItemToKit: async (input: unknown) => (h.calls.push(["pick", input]), h.result),
  listLibraryItems: async (input: unknown) => (h.calls.push(["list", input]), h.result),
}));

beforeEach(() => {
  h.result = { ok: false, code: "denied" };
  h.calls.length = 0;
});

const post = (body?: string) => new Request("http://localhost/api/library/x", { method: "POST", headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body }) });

describe("권한 검사 먼저", () => {
  it("keep: 본문 없음·JSON 아님 → 로그인 안 됨이면 403(서비스에 빈 입력으로 넘김)", async () => {
    const { POST } = await import("@/app/api/library/keep/route");
    for (const b of [undefined, "not json", "[]"]) {
      h.calls.length = 0;
      expect((await POST(post(b))).status).toBe(403);
      expect(h.calls).toEqual([["keep", { url: undefined }]]);
    }
  });
  it("keep: 권한 있으면 같은 잘못된 본문은 400(서비스의 invalid_input)", async () => {
    const { POST } = await import("@/app/api/library/keep/route");
    h.result = { ok: false, code: "invalid_input" };
    expect((await POST(post("not json"))).status).toBe(400);
  });
  it("pick 복사: 본문 없음 → 403, 권한 있으면 400", async () => {
    const { POST } = await import("@/app/api/library/pick/route");
    expect((await POST(post())).status).toBe(403);
    h.result = { ok: false, code: "invalid_input" };
    expect((await POST(post("{"))).status).toBe(400);
  });
  it("pick 목록: 대상이 잘못돼도 권한 없으면 403, 권한 있으면 400, 맞는 대상은 200", async () => {
    const { GET } = await import("@/app/api/library/pick/route");
    const get = (t: string) => GET(new Request(`http://localhost/api/library/pick?target=${t}`));
    expect((await get("nope")).status).toBe(403);
    h.result = { ok: true, items: [], total: 0, page: 1, pageSize: 24 };
    expect((await get("nope")).status).toBe(400);
    expect((await get("threads")).status).toBe(200);
  });
});
