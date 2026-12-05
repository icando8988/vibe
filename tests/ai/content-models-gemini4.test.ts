import { describe, expect, it } from "vitest";
import {
  CONTENT_MODELS_VERIFIED_AT,
  findContentModel,
  getContentModels,
  getDefaultContentModel,
  resolveContentModel,
} from "@/kits/shared/ai/content-models";
import { AI_ENGINES, defaultModel } from "@/server/kit-instagram/lib/cardnews/ai/models";
import { NANO_BANANA_MODEL_CONFIGS } from "@/kits/shared/ai/nano-banana-config";

/**
 * Gemini 4 추가(IT12master msg_2c02859e27be, CC-BACKEND-01 2026-12-05).
 * 공식 문서에서 generateContent 지원이 확인된 hydrogen·neon만 넣고, carbon(문서에 generateContent 없음)·argon(12-15 폐기)은 넣지 않는다.
 * 기본값·저장값은 바꾸지 않는다(Gemini 기본 3.8 Flash, 카드뉴스 기본 3.7 Flash).
 */
describe("공용 목록: Gemini 4 맨 위, 기본값 그대로", () => {
  const gemini = getContentModels("gemini");
  it("맨 위 두 칸이 gemini-4-hydrogen·gemini-4-neon(Stable, generateContent)", () => {
    expect(gemini.slice(0, 2).map((m) => [m.value, m.lifecycle, m.endpoint, m.rank])).toEqual([
      ["gemini-4-hydrogen", "stable", "generate-content", 1],
      ["gemini-4-neon", "stable", "generate-content", 2],
    ]);
    expect(gemini.map((m) => m.value)).toEqual([
      "gemini-4-hydrogen", "gemini-4-neon", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview",
    ]);
    expect(CONTENT_MODELS_VERIFIED_AT).toBe("2026-12-05");
  });
  it("carbon·argon은 없다", () => {
    expect(findContentModel("gemini-4-carbon")).toBeUndefined();
    expect(findContentModel("gemini-4-argon")).toBeUndefined();
  });
  it("Neon은 유료 등급 키만이라고 안내, 3.7·3.5 Flash는 넘어가는 모델 안내", () => {
    expect(findContentModel("gemini-4-neon")?.purpose).toContain("유료 등급 키만");
    expect(findContentModel("gemini-3.7-flash")?.purpose).toContain("3.8 Flash로 넘어감");
    expect(findContentModel("gemini-3.5-flash")?.purpose).toContain("3.6 Flash로 넘어감");
  });
  it("기본값은 그대로: Gemini 3.8 Flash, 다른 공급자도 예전과 같음", () => {
    expect(getDefaultContentModel("gemini")).toBe("gemini-3.8-flash");
    expect(getDefaultContentModel("openai")).toBe("gpt-6.2-astra");
    expect(getDefaultContentModel("anthropic")).toBe(getContentModels("anthropic").find((m) => m.lifecycle === "stable")?.value);
    // 저장값이 없거나 모르는 값이면 기본값, 저장된 값은 그대로(새 모델 포함)
    expect(resolveContentModel("gemini", undefined)).toBe("gemini-3.8-flash");
    expect(resolveContentModel("gemini", "gemini-4-carbon")).toBe("gemini-3.8-flash");
    expect(resolveContentModel("gemini", "gemini-3.7-flash")).toBe("gemini-3.7-flash");
    expect(resolveContentModel("gemini", "gemini-4-hydrogen")).toBe("gemini-4-hydrogen");
    expect(resolveContentModel("gemini", "gemini-2.5-flash")).toBe("gemini-3.8-flash");
  });
});

describe("카드뉴스 목록: Gemini 4 맨 위, 기본값 그대로", () => {
  const engine = AI_ENGINES.find((e) => e.provider === "gemini")!;
  it("맨 위 두 칸이 hydrogen·neon, carbon 없음", () => {
    expect(engine.models.slice(0, 3).map((m) => m.value)).toEqual(["gemini-4-hydrogen", "gemini-4-neon", "gemini-3.7-flash"]);
    expect(engine.models.every((m) => m.value !== "gemini-4-carbon" && m.value !== "gemini-4-argon")).toBe(true);
    expect(engine.models.find((m) => m.value === "gemini-3.7-flash")?.label).toContain("3.8로 넘어감");
  });
  it("기본값 gemini-3.7-flash 그대로(맨 위 stable이 아님)", () => {
    expect(defaultModel("gemini")).toBe("gemini-3.7-flash");
  });
});

describe("이미지 모델: gemini-nano-banana-2.1은 이미 기본 등급(바꾸지 않음)", () => {
  it("NanoBanana 2 · 2K·4K가 gemini-nano-banana-2.1 generateContent", () => {
    expect(NANO_BANANA_MODEL_CONFIGS["nanobanana-2-2k"].modelName).toBe("gemini-nano-banana-2.1");
    expect(NANO_BANANA_MODEL_CONFIGS["nanobanana-2-4k"].endpoint).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent");
  });
});
