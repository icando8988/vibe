/**
 * 인스타·카드뉴스 키 저장(12-12 계정별 키): AI·사진 키는 내 계정 저장소에만 저장·삭제,
 * Meta 앱 자격 키·cron-job.org는 예전처럼 연결 관리 화면 안내(409)만.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ access: vi.fn(), requireAccess: vi.fn(), save: vi.fn(), remove: vi.fn(), list: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("@/server/kit-instagram/lib/cardnews/access", () => ({ checkProgramAccessApi: m.access }));
vi.mock("@/server/kit-instagram/lib/access", () => ({ requireProgramAccess: m.requireAccess }));
vi.mock("@/server/kit-instagram/lib/cardnews/apiKeys", () => ({ getRegisteredApiKeys: vi.fn() }));
vi.mock("@/server/member-channels/service", async () => {
  const core = await import("@/server/member-channels/core");
  const operatorOnly = new Set(["threads_app_id", "threads_app_secret", "facebook_app_id", "facebook_app_secret", "instagram_unified_config_id"]);
  return {
    isMemberFirstKey: (p: string) => core.isMemberApiKeyProvider(p) && !operatorOnly.has(p),
    saveMemberApiKey: m.save, deleteMemberApiKey: m.remove, listMemberApiKeys: m.list, readKeyForOwner: vi.fn(),
  };
});

import { DELETE, POST } from "@/app/api/automation/instagram/settings/api-keys/route";
import { deleteApiKeyAction, saveApiKeyAction } from "@/server/kit-instagram/lib/actions/settings";
import { memberKeyFor } from "@/server/kit-instagram/lib/operatorKeys";

const URL_BASE = "https://www.wonderfulodyssey.com/api/automation/instagram/settings/api-keys";
const post = (body: unknown) => POST(new Request(URL_BASE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const del = (provider: string) => DELETE(new Request(`${URL_BASE}?provider=${provider}`, { method: "DELETE" }));
const form = (entries: Record<string, string>) => { const d = new FormData(); for (const [k, v] of Object.entries(entries)) d.set(k, v); return d; };

beforeEach(() => {
  vi.resetAllMocks();
  m.access.mockResolvedValue({ allowed: true, user: { id: "u1" } });
  m.requireAccess.mockResolvedValue({ id: "u1" });
  m.save.mockResolvedValue({ ok: true });
  m.remove.mockResolvedValue({ ok: true, deleted: true });
});

describe("memberKeyFor", () => {
  it("AI·사진 키는 사이트 이름, Meta 앱 자격 키·cron-job.org·모르는 값은 null", () => {
    expect(memberKeyFor("openai")).toBe("openai_api_key");
    expect(memberKeyFor("pexels")).toBe("pexels_api_key");
    expect(memberKeyFor("apify")).toBe("apify_api_key");
    for (const p of ["facebook_app_id", "facebook_app_secret", "unified_config_id", "cronjob_org_api_key", "nope", 1, null]) expect(memberKeyFor(p)).toBeNull();
  });
});

describe("api-keys 경로", () => {
  it("AI 키 POST는 내 계정에 저장", async () => {
    const res = await post({ provider: "gemini", apiKey: "  AIzaTestKeyValue1234567890  " });
    expect(res.status).toBe(200);
    expect(m.save).toHaveBeenCalledWith("gemini_api_key", "AIzaTestKeyValue1234567890");
  });

  it("Meta 앱 키·cron-job.org POST는 저장하지 않고 연결 관리 안내 409", async () => {
    for (const provider of ["facebook_app_secret", "cronjob_org_api_key"]) {
      const res = await post({ provider, apiKey: "x".repeat(32) });
      expect(res.status).toBe(409);
      expect((await res.json()).settingsHref).toBe("/admin/distribution/connections#cn-keys");
    }
    expect(m.save).not.toHaveBeenCalled();
  });

  it("빈 키·형식 오류는 400, 저장소 실패는 500", async () => {
    expect((await post({ provider: "openai", apiKey: "  " })).status).toBe(400);
    m.save.mockResolvedValueOnce({ ok: false, reason: "invalid_input" });
    expect((await post({ provider: "openai", apiKey: "bad" })).status).toBe(400);
    m.save.mockResolvedValueOnce({ ok: false, reason: "server" });
    expect((await post({ provider: "openai", apiKey: "sk-test" })).status).toBe(500);
  });

  it("권한이 없으면 저장·삭제하지 않는다", async () => {
    m.access.mockResolvedValue({ allowed: false, error: "권한 없음", status: 403 });
    expect((await post({ provider: "openai", apiKey: "sk-test" })).status).toBe(403);
    expect((await del("openai")).status).toBe(403);
    expect(m.save).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("DELETE는 내 키만 지우고, 내 키가 없으면(공용 키만) 409", async () => {
    expect((await del("openai")).status).toBe(200);
    expect(m.remove).toHaveBeenCalledWith("openai_api_key");
    m.remove.mockResolvedValueOnce({ ok: true, deleted: false });
    expect((await del("anthropic")).status).toBe(409);
    expect((await del("facebook_app_id")).status).toBe(409);
    expect(m.remove).toHaveBeenCalledTimes(2);
  });
});

describe("인스타 설정 화면 저장 동작", () => {
  it("AI 키는 내 계정에 저장·삭제하고 두 설정 화면을 새로 고친다", async () => {
    expect(await saveApiKeyAction({}, form({ provider: "perplexity", apiKey: "pplx-test" }))).toEqual({ success: true, notice: "저장했습니다." });
    expect(m.save).toHaveBeenCalledWith("perplexity_api_key", "pplx-test");
    expect(await deleteApiKeyAction({}, form({ provider: "perplexity" }))).toEqual({ success: true, notice: "삭제했습니다." });
    expect(m.remove).toHaveBeenCalledWith("perplexity_api_key");
    expect(m.revalidate).toHaveBeenCalledWith("/admin/automation/instagram/settings");
    expect(m.revalidate).toHaveBeenCalledWith("/admin/automation/instagram/cardnews/settings");
  });

  it("Meta 앱 키는 저장하지 않고 연결 관리 안내", async () => {
    expect((await saveApiKeyAction({}, form({ provider: "facebook_app_id", apiKey: "123456789012345" }))).error).toMatch(/연결 관리/);
    expect((await deleteApiKeyAction({}, form({ provider: "facebook_app_id" }))).error).toMatch(/연결 관리/);
    expect(m.save).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("권한 확인이 실패하면 저장하지 않는다", async () => {
    m.requireAccess.mockRejectedValue(new Error("관리자 권한 필요"));
    await expect(saveApiKeyAction({}, form({ provider: "openai", apiKey: "sk-test" }))).rejects.toThrow("관리자 권한 필요");
    expect(m.save).not.toHaveBeenCalled();
  });
});
