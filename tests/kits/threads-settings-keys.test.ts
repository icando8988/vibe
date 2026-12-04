import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKeyStatusDto } from "@/server/distribution/api-keys/core";

const mocks = vi.hoisted(() => ({
  requireAccess: vi.fn(), list: vi.fn(), effective: vi.fn(), save: vi.fn(), remove: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/kits/threads/lib/access", () => ({ requireProgramAccess: mocks.requireAccess }));
vi.mock("@/server/distribution/api-keys/service", async () => ({
  API_KEY_SPECS: (await import("@/server/distribution/api-keys/core")).API_KEY_SPECS,
  listApiKeyStatus: mocks.list, serverEffectiveEnv: mocks.effective, saveApiKey: mocks.save, deleteApiKey: mocks.remove,
}));
vi.mock("@/kits/threads/lib/posts/memberScheduler", () => ({ CRONJOB_PROVIDER: "cronjob_org_api_key" }));
vi.mock("@/kits/threads/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/server/ai/preferences", () => ({ saveAiPreference: vi.fn() }));

import { deleteApiKeyAction, saveApiKeyAction } from "@/kits/threads/lib/actions/settings";
import { listSettingsKeys } from "@/kits/threads/lib/apiKeys";

const fixtureKey = "test-long-configured-secret-example";
const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};
const keyStatus = (provider: ApiKeyStatusDto["provider"], state: ApiKeyStatusDto["state"]): ApiKeyStatusDto => ({
  provider, label: provider, usedBy: [], state, registeredAt: null, updatedAt: null,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAccess.mockResolvedValue({ id: "test-admin" });
});

describe("Threads 설정 키", () => {
  it("등록 키는 짧은 접두어만 노출하고 환경 키와 짧은 앱 ID는 전부 가린다", async () => {
    mocks.list.mockResolvedValue({ status: "ok", storage: "ready", keys: [
      keyStatus("openai_api_key", "registered"), keyStatus("threads_app_id", "registered"), keyStatus("gemini_api_key", "server_env"),
      keyStatus("threads_app_secret", "registered"),
    ] });
    mocks.effective.mockResolvedValue({ DISTRIBUTION_OPENAI_API_KEY: fixtureKey, THREADS_APP_ID: "12345", DISTRIBUTION_GEMINI_API_KEY: "unexposed-env-fixture", THREADS_APP_SECRET: "hidden-threads-app-secret-fixture" });
    const { keys, writable } = await listSettingsKeys();
    expect(writable).toBe(true);
    expect(keys.get("openai_api_key")?.maskedValue).toBe("test••••••••");
    expect(keys.get("threads_app_id")?.maskedValue).toBe("••••••••");
    expect(keys.get("gemini_api_key")?.maskedValue).toBe("••••••••");
    expect(keys.get("threads_app_secret")?.maskedValue).toBe("••••••••");
    expect(JSON.stringify([...keys])).not.toContain(fixtureKey);
  });

  it("권한 거부 시 키를 읽거나 변경하지 않는다", async () => {
    mocks.list.mockResolvedValue({ status: "denied" });
    mocks.requireAccess.mockRejectedValue(new Error("관리자 권한 필요"));
    expect(await listSettingsKeys()).toEqual({ keys: new Map(), writable: false });
    await expect(saveApiKeyAction({}, form({ provider: "openai", apiKey: fixtureKey }))).rejects.toThrow("관리자 권한 필요");
    await expect(deleteApiKeyAction({}, form({ provider: "openai", confirm: "yes" }))).rejects.toThrow("관리자 권한 필요");
    expect(mocks.effective).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("Threads 앱 시크릿은 등록된 키만 있어도 복호화를 요청하지 않고 고정 마스크로 표시한다", async () => {
    mocks.list.mockResolvedValue({ status: "ok", storage: "ready", keys: [keyStatus("threads_app_secret", "registered")] });
    const { keys } = await listSettingsKeys();
    expect(keys.get("threads_app_secret")).toEqual({ state: "registered", maskedValue: "••••••••" });
    expect(mocks.effective).not.toHaveBeenCalled();
  });

  it("기존 공용 저장소에 저장하고 삭제 확인 값 yes를 넘긴다", async () => {
    mocks.save.mockResolvedValue("key_saved");
    mocks.remove.mockResolvedValue("key_deleted");
    expect(await saveApiKeyAction({}, form({ provider: "openai", apiKey: fixtureKey }))).toEqual({ success: true });
    expect(mocks.save).toHaveBeenCalledWith("openai_api_key", fixtureKey);
    expect(await deleteApiKeyAction({}, form({ provider: "openai" }))).toHaveProperty("error");
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(await deleteApiKeyAction({}, form({ provider: "openai", confirm: "yes" }))).toEqual({ success: true });
    expect(mocks.remove).toHaveBeenCalledWith("openai_api_key", "yes");
  });
});
