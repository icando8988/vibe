import { describe, expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("@/app/admin/distribution/connections/ai-preference-actions", () => ({ saveAiPreferenceAction: async () => {} }));
const { AiModelForms, AiProviderChoice } = await import("@/app/admin/distribution/connections/ai-model-forms");
import { defaultAiPreferences, type AiPrefReadResult } from "@/server/ai/preferences-core";
import type { ApiKeyStatusDto } from "@/server/distribution/api-keys/core";

const ok = (over: Partial<ReturnType<typeof defaultAiPreferences>> = {}): AiPrefReadResult => ({ status: "ok", storage: "ready", prefs: { ...defaultAiPreferences(), ...over } });
const key = (provider: ApiKeyStatusDto["provider"], state: ApiKeyStatusDto["state"]): ApiKeyStatusDto => ({ provider, label: provider, usedBy: [], state, registeredAt: null, updatedAt: null });

describe("AI 고르기 마크업", () => {
  it("모델 목록은 최신순, 공급자 기본값(Gemini는 gemini-4-hydrogen)이 미리 골라짐, Preview는 (미리보기) 표시, 키·비밀값 없음", () => {
    const html = renderToStaticMarkup(h(AiModelForms, { provider: "gemini", prefs: ok(), label: "Gemini" }));
    const values = [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    expect(values.slice(0, 8)).toEqual(["gemini-4-hydrogen", "gemini-4-neon", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview"]);
    expect(html).toMatch(/<option value="gemini-4-hydrogen" selected="">/);
    expect(html).toContain("(미리보기)");
    expect(html).toContain('name="key" value="model_gemini"');
    expect(html).toContain('name="key" value="image_model"'); // Gemini만 이미지 모델
    expect(html).toMatch(/<option value="nanobanana-2-2k" selected="">/);
    expect(html).not.toMatch(/password|api_key|sk-/i);
  });

  it("저장된 모델이 미리 골라지고, Gemini가 아니면 이미지 칸 없음, 저장소 준비 전이면 양식 없음", () => {
    const html = renderToStaticMarkup(h(AiModelForms, { provider: "anthropic", prefs: ok({ models: { ...defaultAiPreferences().models, anthropic: "claude-sonnet-5" }, saved: ["model_anthropic"] }), label: "Claude" }));
    expect(html).toMatch(/<option value="claude-sonnet-5" selected="">/);
    expect(html).toContain("저장한 모델을 씁니다.");
    expect(html).not.toContain("image_model");
    expect(renderToStaticMarkup(h(AiModelForms, { provider: "openai", prefs: { ...ok(), storage: "not_ready" } as AiPrefReadResult, label: "x" }))).toBe("");
  });

  it("공급자 고르기: 키 없는 공급자는 (키 등록 필요)·고를 수 없음", () => {
    const html = renderToStaticMarkup(h(AiProviderChoice, { prefs: ok(), keys: [key("openai_api_key", "registered"), key("anthropic_api_key", "missing"), key("gemini_api_key", "server_env")] }));
    expect(html).toMatch(/<option value="anthropic" disabled="">Anthropic Claude \(키 등록 필요\)<\/option>/);
    expect(html).toMatch(/<option value="openai" selected="">OpenAI<\/option>/);
    expect(html).toMatch(/<option value="gemini">Google Gemini<\/option>/);
  });
});
