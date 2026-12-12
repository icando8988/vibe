import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKeyStatusDto } from "@/server/distribution/api-keys/core";

const mocks = vi.hoisted(() => ({
  requireAccess: vi.fn(), list: vi.fn(), effective: vi.fn(), save: vi.fn(), remove: vi.fn(), revalidate: vi.fn(),
  memberList: vi.fn(), memberSave: vi.fn(), memberRemove: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/kits/threads/lib/access", () => ({ requireProgramAccess: mocks.requireAccess }));
vi.mock("@/server/distribution/api-keys/service", async () => ({
  API_KEY_SPECS: (await import("@/server/distribution/api-keys/core")).API_KEY_SPECS,
  listApiKeyStatus: mocks.list, serverEffectiveEnv: mocks.effective, saveApiKey: mocks.save, deleteApiKey: mocks.remove,
}));
// 12-12 계정별 키: AI·사진 키는 내 계정 저장소, Threads 앱 키·cron-job.org는 공용 전용(service의 isMemberFirstKey와 같은 판정).
vi.mock("@/server/member-channels/service", () => ({
  isMemberFirstKey: (p: string) => ["openai_api_key", "gemini_api_key", "perplexity_api_key", "pixabay_api_key", "pexels_api_key"].includes(p),
  listMemberApiKeys: mocks.memberList, saveMemberApiKey: mocks.memberSave, deleteMemberApiKey: mocks.memberRemove,
  readKeyForOwner: vi.fn(),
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
  mocks.memberList.mockResolvedValue({ ok: true, keys: [] });
});

describe("Threads 설정 키", () => {
  it("공용 전용 키(Threads 앱)는 짧은 접두어만·전부 가림, 계정별 키는 내 키/공용 키 사용 중으로만 보이고 값은 싣지 않는다", async () => {
    mocks.list.mockResolvedValue({ status: "ok", storage: "ready", keys: [
      keyStatus("openai_api_key", "registered"), keyStatus("threads_app_id", "registered"), keyStatus("gemini_api_key", "server_env"),
      keyStatus("threads_app_secret", "registered"),
    ] });
    mocks.effective.mockResolvedValue({ DISTRIBUTION_OPENAI_API_KEY: fixtureKey, THREADS_APP_ID: "12345", DISTRIBUTION_GEMINI_API_KEY: "unexposed-env-fixture", THREADS_APP_SECRET: "hidden-threads-app-secret-fixture" });
    const { keys, writable } = await listSettingsKeys();
    expect(writable).toBe(true);
    expect(keys.get("openai_api_key")).toEqual({ state: "shared" });
    expect(keys.get("threads_app_id")?.maskedValue).toBe("••••••••");
    expect(keys.get("gemini_api_key")).toEqual({ state: "shared" });
    expect(keys.get("perplexity_api_key")).toEqual({ state: "missing" });
    expect(keys.get("threads_app_secret")?.maskedValue).toBe("••••••••");
    expect(JSON.stringify([...keys])).not.toContain(fixtureKey);
  });

  it("내 계정에 키가 있으면 공용 키보다 앞서 「내 키 등록됨」(값·앞 글자 없음)", async () => {
    mocks.list.mockResolvedValue({ status: "ok", storage: "ready", keys: [keyStatus("openai_api_key", "registered")] });
    mocks.memberList.mockResolvedValue({ ok: true, keys: [{ provider: "openai_api_key", mine: true, updatedAt: null }, { provider: "pexels_api_key", mine: true, updatedAt: null }] });
    const { keys } = await listSettingsKeys();
    expect(keys.get("openai_api_key")).toEqual({ state: "mine", maskedValue: "••••••••" });
    expect(keys.get("pexels_api_key")).toEqual({ state: "mine", maskedValue: "••••••••" });
  });

  it("권한 거부 시 키를 읽거나 변경하지 않는다", async () => {
    mocks.list.mockResolvedValue({ status: "denied" });
    mocks.memberList.mockResolvedValue({ ok: false, reason: "forbidden" });
    mocks.requireAccess.mockRejectedValue(new Error("관리자 권한 필요"));
    expect(await listSettingsKeys()).toEqual({ keys: new Map(), writable: false });
    await expect(saveApiKeyAction({}, form({ provider: "openai", apiKey: fixtureKey }))).rejects.toThrow("관리자 권한 필요");
    await expect(deleteApiKeyAction({}, form({ provider: "openai", confirm: "yes" }))).rejects.toThrow("관리자 권한 필요");
    expect(mocks.effective).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.memberSave).not.toHaveBeenCalled();
    expect(mocks.memberRemove).not.toHaveBeenCalled();
  });

  it("Threads 앱 시크릿은 등록된 키만 있어도 복호화를 요청하지 않고 고정 마스크로 표시한다", async () => {
    mocks.list.mockResolvedValue({ status: "ok", storage: "ready", keys: [keyStatus("threads_app_secret", "registered")] });
    const { keys } = await listSettingsKeys();
    expect(keys.get("threads_app_secret")).toEqual({ state: "registered", maskedValue: "••••••••" });
    expect(mocks.effective).not.toHaveBeenCalled();
  });

  it("AI 키는 내 계정 저장소에만 저장·삭제하고 공용 저장소는 건드리지 않는다", async () => {
    mocks.memberSave.mockResolvedValue({ ok: true });
    mocks.memberRemove.mockResolvedValue({ ok: true, deleted: true });
    expect(await saveApiKeyAction({}, form({ provider: "openai", apiKey: fixtureKey }))).toEqual({ success: true });
    expect(mocks.memberSave).toHaveBeenCalledWith("openai_api_key", fixtureKey);
    expect(await deleteApiKeyAction({}, form({ provider: "openai" }))).toHaveProperty("error");
    expect(mocks.memberRemove).not.toHaveBeenCalled();
    expect(await deleteApiKeyAction({}, form({ provider: "openai", confirm: "yes" }))).toEqual({ success: true });
    expect(mocks.memberRemove).toHaveBeenCalledWith("openai_api_key");
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("내 계정 저장이 실패하면 공용 저장소로 대신 저장하지 않고 오류", async () => {
    mocks.memberSave.mockResolvedValue({ ok: false, reason: "server" });
    expect(await saveApiKeyAction({}, form({ provider: "gemini", apiKey: fixtureKey }))).toHaveProperty("error");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("Threads 앱 키는 공용 OAuth와 같은 값을 쓰도록 공용 저장소에 저장하고 삭제 확인 값 yes를 넘긴다", async () => {
    mocks.save.mockResolvedValue("key_saved");
    mocks.remove.mockResolvedValue("key_deleted");
    expect(await saveApiKeyAction({}, form({ provider: "threads_app_id", apiKey: "123456789012345" }))).toEqual({ success: true });
    expect(mocks.save).toHaveBeenCalledWith("threads_app_id", "123456789012345");
    expect(await deleteApiKeyAction({}, form({ provider: "threads_app_id", confirm: "yes" }))).toEqual({ success: true });
    expect(mocks.remove).toHaveBeenCalledWith("threads_app_id", "yes");
    expect(mocks.memberSave).not.toHaveBeenCalled();
    expect(mocks.memberRemove).not.toHaveBeenCalled();
  });
});
