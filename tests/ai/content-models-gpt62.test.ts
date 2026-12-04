import { describe, expect, it } from "vitest";
import {
  CONTENT_MODEL_OPTIONS,
  contentModelLabel,
  findContentModel,
  getContentModels,
  getDefaultContentModel,
  resolveContentModel,
} from "@/kits/shared/ai/content-models";
import { isOpenAIReasoningModel, openAIGenerationParams } from "@/kits/shared/ai/openai-request-params";

// 2026-12-05 주인님 지시 "GPT-6.2 모델이 없어 찾아보고 추가해" — 공식 문서(developers.openai.com/api/docs/models)에서 확인한 두 ID.
describe("GPT-6.2 모델 추가(2026-12-05)", () => {
  it("OpenAI 목록 맨 앞에 Astra(1)·Sol(2), 둘 다 stable·추론형·chat-completions", () => {
    const openai = getContentModels("openai");
    expect(openai.slice(0, 2).map((m) => [m.value, m.name, m.rank])).toEqual([
      ["gpt-6.2-astra", "GPT-6.2 Astra", 1],
      ["gpt-6.2-sol", "GPT-6.2 Sol", 2],
    ]);
    for (const v of ["gpt-6.2-astra", "gpt-6.2-sol"]) {
      expect(findContentModel(v)).toMatchObject({ provider: "openai", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions" });
    }
    expect(contentModelLabel(openai[0]!)).toBe("GPT-6.2 Astra · 추론형 · 최상위 품질이 필요한 글");
    expect(contentModelLabel(openai[1]!)).toBe("GPT-6.2 Sol · 추론형 · 일반 작업");
  });

  it("기존 OpenAI 모델은 하나도 빠지지 않고 순서만 두 칸 뒤로", () => {
    expect(getContentModels("openai").map((m) => m.value)).toEqual([
      "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna",
      "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-4.1", "gpt-4o", "gpt-4o-mini",
    ]);
    expect(getContentModels("openai").map((m) => m.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(new Set(CONTENT_MODEL_OPTIONS.map((m) => m.value)).size).toBe(CONTENT_MODEL_OPTIONS.length);
  });

  it("공용 기본값은 Astra로 바뀌고, 저장된 옛 선택은 그대로 유지", () => {
    expect(getDefaultContentModel("openai")).toBe("gpt-6.2-astra");
    expect(resolveContentModel("openai", "gpt-6.1-sol")).toBe("gpt-6.1-sol");
    expect(resolveContentModel("openai", "gpt-6-astra")).toBe("gpt-6-astra");
    expect(resolveContentModel("openai", "gpt-6.2-sol")).toBe("gpt-6.2-sol");
    expect(resolveContentModel("openai", "gpt-5")).toBe("gpt-5.6-sol");
  });

  it("GPT-6.2도 추론 모델 규칙(temperature 빼고 max_completion_tokens)을 따른다", () => {
    for (const v of ["gpt-6.2-astra", "gpt-6.2-sol"]) {
      expect(isOpenAIReasoningModel(v)).toBe(true);
      const p = openAIGenerationParams(v, { temperature: 0.7, maxTokens: 500 });
      expect(p.temperature).toBeUndefined();
      expect(p.max_tokens).toBeUndefined();
      expect(p.max_completion_tokens).toBeGreaterThanOrEqual(4000);
    }
  });
});
