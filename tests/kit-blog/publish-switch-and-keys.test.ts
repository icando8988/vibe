import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ rpc: vi.fn(), client: true, readKey: vi.fn() }));
vi.mock("@/server/distribution/blog/service", () => ({
  getServiceRpcClient: () => (m.client ? { rpc: m.rpc } : null),
}));
vi.mock("@/server/member-channels/service", () => ({ readKeyForOwner: m.readKey }));

const { isBlogPublishOpen } = await import("@/app/admin/automation/blog/_utils/publishSwitch");
const { getUserApiKey } = await import("@/app/admin/automation/blog/_utils/apiKeys");

const row = (scope: string, on: boolean) => ({ scope, live_enabled: on, version: 1, reason: "r", updated_by: null, updated_at: "2026-12-04T00:00:00Z" });
const ACTOR = "00000000-0000-4000-8000-000000000001";

describe("블로그 키트 게시 스위치(global + blog 둘 다 켜져야 열림, 기본 닫힘)", () => {
  beforeEach(() => { m.rpc.mockReset(); m.client = true; });

  it("둘 다 켜져 있으면 열림, 관리자 id로 읽기 함수만 부른다", async () => {
    m.rpc.mockResolvedValue({ data: [row("global", true), row("blog", true), row("threads", false)], error: null });
    await expect(isBlogPublishOpen(ACTOR)).resolves.toBe(true);
    expect(m.rpc).toHaveBeenCalledWith("distribution_get_live_controls", { p_actor_id: ACTOR });
  });

  it.each([
    ["global 꺼짐", { data: [row("global", false), row("blog", true)], error: null }],
    ["blog 꺼짐", { data: [row("global", true), row("blog", false)], error: null }],
    ["blog 행 없음", { data: [row("global", true)], error: null }],
    ["DB 오류(관리자 아님 등)", { data: null, error: { message: "denied" } }],
    ["모양이 틀린 응답", { data: [{ scope: "blog" }], error: null }],
  ])("%s이면 닫힘", async (_n, res) => {
    m.rpc.mockResolvedValue(res);
    await expect(isBlogPublishOpen(ACTOR)).resolves.toBe(false);
  });

  it("서버 키가 없거나 호출이 던지면 닫힘", async () => {
    m.client = false;
    await expect(isBlogPublishOpen(ACTOR)).resolves.toBe(false);
    m.client = true;
    m.rpc.mockRejectedValue(new Error("network"));
    await expect(isBlogPublishOpen(ACTOR)).resolves.toBe(false);
  });
});

describe("블로그 키트 API 키는 내 계정 키 → 운영자 키 순서의 암호화 저장소에서만 읽는다(12-12)", () => {
  beforeEach(() => m.readKey.mockReset().mockResolvedValue("k"));

  it.each([
    ["openai", "openai_api_key"],
    ["anthropic", "anthropic_api_key"],
    ["gemini", "gemini_api_key"],
    ["perplexity", "perplexity_api_key"],
    ["youtube_api_key", "youtube_api_key"],
    ["pexels", "pexels_api_key"],
    ["apify", "apify_api_key"],
  ] as const)("%s → %s", async (kit, op) => {
    const from = vi.fn();
    await expect(getUserApiKey({ from }, "u", kit)).resolves.toBe("k");
    expect(m.readKey).toHaveBeenCalledWith("u", op);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("외부 게시 세 경로가 스위치를 먼저 확인한다", () => {
  it.each([
    "src/app/api/automation/blog/extension/task/route.ts",
    "src/app/api/automation/blog/extension/posts/[id]/start/route.ts",
    "src/app/api/automation/blog/posts/[id]/extension-handoff/route.ts",
  ])("%s", (path) => {
    const src = readFileSync(path, "utf8");
    const gate = src.indexOf("isBlogPublishOpen(");
    const firstWrite = src.indexOf(".update(");
    expect(gate).toBeGreaterThan(0);
    expect(firstWrite).toBeGreaterThan(gate);
  });

  it("키트 코드에 평문 user_api_keys·programs·usage_logs 읽기가 남지 않는다", () => {
    for (const path of ["src/app/admin/automation/blog/_utils/apiKeys.ts", "src/app/admin/automation/blog/_utils/cleanupUsageLog.ts", "src/app/api/automation/blog/cron/cleanup-images/route.ts", "src/app/admin/automation/blog/dashboard/page.tsx"]) {
      const src = readFileSync(path, "utf8");
      expect(src).not.toMatch(/from\(['"](user_api_keys|programs|usage_logs)['"]\)/);
    }
  });
});
