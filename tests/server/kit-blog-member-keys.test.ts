/**
 * 블로그 키트 설정 화면 내 키(12-12 계정별 키): AI 키 일곱 개만 내 계정 저장소에 저장·삭제, 상태는 내 키/공용 키/미등록만.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ access: vi.fn(), save: vi.fn(), remove: vi.fn(), list: vi.fn(), operator: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("@/app/admin/automation/blog/_utils/access", () => ({ checkProgramAccessApi: m.access }));
vi.mock("@/server/distribution/api-keys/service", () => ({ listApiKeyStatus: m.operator }));
vi.mock("@/server/member-channels/service", () => ({ saveMemberApiKey: m.save, deleteMemberApiKey: m.remove, listMemberApiKeys: m.list }));

import { deleteMyKeyAction, getMyKeyStates, saveMyKeyAction } from "@/app/admin/automation/blog/_utils/myKeys";

const form = (entries: Record<string, string>) => { const d = new FormData(); for (const [k, v] of Object.entries(entries)) d.set(k, v); return d; };

beforeEach(() => {
  vi.resetAllMocks();
  m.access.mockResolvedValue({ allowed: true, user: { id: "u1" } });
  m.save.mockResolvedValue({ ok: true });
  m.remove.mockResolvedValue({ ok: true, deleted: true });
});

describe("블로그 내 키 상태", () => {
  it("내 키 > 공용 키 > 미등록 순서로만 알려 주고 값은 싣지 않는다", async () => {
    m.list.mockResolvedValue({ ok: true, keys: [{ provider: "openai_api_key", mine: true, updatedAt: null }, { provider: "gemini_api_key", mine: false, updatedAt: null }] });
    m.operator.mockResolvedValue({ status: "ok", storage: "ready", keys: [
      { provider: "openai_api_key", state: "registered" }, { provider: "gemini_api_key", state: "server_env" }, { provider: "perplexity_api_key", state: "missing" },
    ] });
    const r = await getMyKeyStates();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.keys).toHaveLength(7);
    expect(r.keys.find((k) => k.provider === "openai_api_key")?.state).toBe("mine");
    expect(r.keys.find((k) => k.provider === "gemini_api_key")?.state).toBe("shared");
    expect(r.keys.find((k) => k.provider === "perplexity_api_key")?.state).toBe("missing");
    expect(Object.keys(r.keys[0]!).sort()).toEqual(["provider", "state"]);
  });

  it("권한이 없거나 내 계정 저장소를 못 읽으면 ok:false", async () => {
    m.access.mockResolvedValue({ allowed: false, error: "권한 없음", status: 403 });
    expect(await getMyKeyStates()).toEqual({ ok: false });
    expect(m.list).not.toHaveBeenCalled();
    m.access.mockResolvedValue({ allowed: true, user: { id: "u1" } });
    m.list.mockResolvedValue({ ok: false, reason: "server" });
    m.operator.mockResolvedValue({ status: "error" });
    expect(await getMyKeyStates()).toEqual({ ok: false });
  });
});

describe("블로그 내 키 저장·삭제", () => {
  it("AI 키는 내 계정에 저장·삭제하고 설정 화면을 새로 고친다", async () => {
    expect(await saveMyKeyAction({}, form({ provider: "youtube_api_key", apiKey: "  AIzaYoutube123  " }))).toEqual({ success: true, notice: "저장했습니다." });
    expect(m.save).toHaveBeenCalledWith("youtube_api_key", "AIzaYoutube123");
    expect(await deleteMyKeyAction({}, form({ provider: "youtube_api_key" }))).toEqual({ success: true, notice: "삭제했습니다." });
    expect(m.remove).toHaveBeenCalledWith("youtube_api_key");
    expect(m.revalidate).toHaveBeenCalledWith("/admin/automation/blog/settings");
  });

  it("목록 밖 키(앱 자격 키·cron-job.org)와 빈 값은 저장하지 않는다", async () => {
    for (const provider of ["threads_app_secret", "facebook_app_id", "cronjob_org_api_key", "google_client_secret", "nope"]) {
      expect((await saveMyKeyAction({}, form({ provider, apiKey: "x" }))).error).toBeTruthy();
      expect((await deleteMyKeyAction({}, form({ provider }))).error).toBeTruthy();
    }
    expect((await saveMyKeyAction({}, form({ provider: "openai_api_key", apiKey: "   " }))).error).toBeTruthy();
    expect(m.save).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("권한이 없으면 저장·삭제하지 않는다", async () => {
    m.access.mockResolvedValue({ allowed: false, error: "권한 없음", status: 403 });
    expect(await saveMyKeyAction({}, form({ provider: "openai_api_key", apiKey: "sk-test" }))).toEqual({ error: "권한 없음" });
    expect(await deleteMyKeyAction({}, form({ provider: "openai_api_key" }))).toEqual({ error: "권한 없음" });
    expect(m.save).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("저장소 실패는 오류로 알리고 형식 오류는 따로 안내", async () => {
    m.save.mockResolvedValueOnce({ ok: false, reason: "invalid_input" });
    expect((await saveMyKeyAction({}, form({ provider: "openai_api_key", apiKey: "bad" }))).error).toMatch(/형식/);
    m.save.mockResolvedValueOnce({ ok: false, reason: "server" });
    expect((await saveMyKeyAction({}, form({ provider: "openai_api_key", apiKey: "sk-x" }))).error).toMatch(/완료하지 못했습니다/);
  });
});
