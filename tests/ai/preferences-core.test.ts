import { describe, expect, it, vi } from "vitest";
import { AI_PREF_RPC, defaultAiPreferences, isValidAiPref, readAiPreferences, saveAiPreference, type AiPrefDeps } from "@/server/ai/preferences-core";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
type Rpc = (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
const deps = (rpc: Rpc | null, ok = true): AiPrefDeps => ({
  resolveActor: async () => (ok ? { ok: true, actorId: ADMIN } : { ok: false, reason: "forbidden" }),
  getClient: () => (rpc ? { rpc } : null) as ReturnType<AiPrefDeps["getClient"]>,
});

describe("AI 선택 읽기", () => {
  it("기본: OpenAI, 공급자별 맨 위 stable, 이미지 2K, 저장 칸 없음", () => {
    expect(defaultAiPreferences()).toEqual({
      provider: "openai",
      models: { openai: "gpt-6.2-astra", anthropic: "claude-fable-5", gemini: "gemini-4-hydrogen" },
      imageModel: "nanobanana-2-2k",
      saved: [],
    });
  });

  it("저장된 값 반영, 목록 밖 값·모르는 칸은 버리고 기본, 옛 이름은 대체", async () => {
    const rpc = vi.fn<Rpc>(async () => ({
      data: [
        { pref_key: "content_provider", pref_value: "gemini" },
        { pref_key: "model_gemini", pref_value: "gemini-2.5-pro" },
        { pref_key: "model_openai", pref_value: "없는모델" },
        { pref_key: "image_model", pref_value: "nanobanana-pro" },
        { pref_key: "secret", pref_value: "x" },
      ],
      error: null,
    }));
    const r = await readAiPreferences(deps(rpc));
    expect(r).toMatchObject({ status: "ok", storage: "ready", prefs: { provider: "gemini", models: { gemini: "gemini-3.8-flash", openai: "gpt-6.2-astra" }, imageModel: "nanobanana-pro" } });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(AI_PREF_RPC.list, { p_actor_id: ADMIN });
  });

  it("관리자 아님 → denied(RPC 0), 저장소 없음 → 기본·not_ready, RPC 오류·예외 → 기본", async () => {
    const rpc = vi.fn<Rpc>();
    expect(await readAiPreferences(deps(rpc, false))).toEqual({ status: "denied" });
    expect(rpc).not.toHaveBeenCalled();
    expect(await readAiPreferences(deps(null))).toEqual({ status: "ok", prefs: defaultAiPreferences(), storage: "not_ready" });
    expect(await readAiPreferences(deps(async () => ({ data: null, error: { code: "42501" } })))).toMatchObject({ prefs: defaultAiPreferences() });
    expect(await readAiPreferences(deps(async () => { throw new Error("lost"); }))).toMatchObject({ prefs: defaultAiPreferences() });
  });
});

describe("AI 선택 저장", () => {
  it.each([
    ["content_provider", "anthropic", true],
    ["content_provider", "mistral", false],
    ["model_openai", "gpt-4o-mini", true],
    ["model_openai", "claude-sonnet-5", false],
    ["model_openai", "gpt-5", false], // 옛 이름은 저장하지 않는다(목록 값만)
    ["model_gemini", "gemini-3.1-pro-preview", true], // Preview는 고를 수는 있다(기본값만 아님)
    ["image_model", "nanobanana", true],
    ["image_model", "dall-e", false],
    ["api_key", "x", false],
  ] as const)("%s = %s → 유효 %s", (k, v, ok) => {
    expect(isValidAiPref(k, v)).toBe(ok);
  });

  it("유효하면 save RPC 1회(관리자 번호·칸·값만), 잘못된 값은 RPC 0", async () => {
    const rpc = vi.fn<Rpc>(async () => ({ data: [{}], error: null }));
    expect(await saveAiPreference(deps(rpc), "model_anthropic", "claude-opus-5")).toBe("pref_saved");
    expect(rpc).toHaveBeenCalledExactlyOnceWith(AI_PREF_RPC.save, { p_actor_id: ADMIN, p_key: "model_anthropic", p_value: "claude-opus-5" });
    rpc.mockClear();
    expect(await saveAiPreference(deps(rpc), "model_anthropic", "gpt-4o")).toBe("pref_invalid");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("관리자 아님 denied, 저장소 없음 not_ready, 42501 denied, 그 밖 오류·예외 failed", async () => {
    expect(await saveAiPreference(deps(vi.fn<Rpc>(), false), "content_provider", "openai")).toBe("pref_denied");
    expect(await saveAiPreference(deps(null), "content_provider", "openai")).toBe("pref_storage_not_ready");
    expect(await saveAiPreference(deps(async () => ({ data: null, error: { code: "42501" } })), "content_provider", "openai")).toBe("pref_denied");
    expect(await saveAiPreference(deps(async () => ({ data: null, error: { code: "23514" } })), "content_provider", "openai")).toBe("pref_failed");
    expect(await saveAiPreference(deps(async () => { throw new Error("x"); }), "content_provider", "openai")).toBe("pref_failed");
  });
});
