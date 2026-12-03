import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ save: vi.fn(), del: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error("redirect:" + href); } }));
vi.mock("@/server/distribution/api-keys/service", () => ({ saveApiKey: m.save, deleteApiKey: m.del }));

const { saveApiKeyAction, deleteApiKeyAction } = await import("@/app/admin/distribution/connections/api-key-actions");

function fd(o: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
}

describe("API 등록 서버 동작", () => {
  beforeEach(() => {
    m.save.mockReset().mockResolvedValue("key_saved");
    m.del.mockReset().mockResolvedValue("key_deleted");
  });

  it("저장은 provider와 값만 넘기고, 주소에는 안내 코드만 남긴다", async () => {
    const secret = "sk-test-" + "b".repeat(30);
    await expect(saveApiKeyAction(fd({ provider: "openai_api_key", value: secret }))).rejects.toThrow("redirect:/admin/distribution/connections?notice=key_saved");
    expect(m.save).toHaveBeenCalledWith("openai_api_key", secret);
    m.save.mockResolvedValue("key_invalid");
    await expect(saveApiKeyAction(fd({ provider: "x", value: secret }))).rejects.toThrow(/notice=key_invalid$/);
  });

  it("삭제는 확인 값을 넘긴다", async () => {
    await expect(deleteApiKeyAction(fd({ provider: "openai_api_key", confirm: "yes" }))).rejects.toThrow("redirect:/admin/distribution/connections?notice=key_deleted");
    expect(m.del).toHaveBeenCalledWith("openai_api_key", "yes");
  });
});
