import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/automation/tistory/extension/[...operation]/route";

const { requestExtension } = vi.hoisted(() => ({ requestExtension: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/publish-hub/tistory-extension", () => ({ requestTistoryExtension: requestExtension }));

const id = "00000000-0000-4000-8000-00000000b1a1";
const runId = "00000000-0000-4000-8000-00000000b1a2";

function send(operation: string[], input: object) {
  return POST(new Request("https://site.example/api/automation/tistory/extension", {
    method: "POST",
    headers: { authorization: "Bearer test-code", "content-type": "application/json" },
    body: JSON.stringify(input),
  }), { params: Promise.resolve({ operation }) });
}

describe("VIBE 티스토리 확장 API", () => {
  beforeEach(() => requestExtension.mockReset());

  it("확장이 입력 결과를 저장했다고 확인할 수 있는 응답을 돌려준다", async () => {
    requestExtension.mockResolvedValue({ ok: true, publication: { state: "ready" } });
    const response = await send(["posts", id, "input-result"], { runId, status: "completed" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, persisted: true, status: "completed" });
    expect(requestExtension).toHaveBeenCalledWith("Bearer test-code", "input-result", id, expect.objectContaining({ runId, status: "completed" }));
  });

  it("유효하지 않은 연결 코드에는 글을 전달하지 않는다", async () => {
    requestExtension.mockResolvedValue({ ok: false, code: "DENIED", message: "연결 코드를 확인해 주세요." });
    const response = await send(["task"], { blogName: "owner-blog" });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "연결 코드를 확인해 주세요." });
  });
});
