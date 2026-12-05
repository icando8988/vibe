import { describe, expect, it } from "vitest";
import { AI_ENGINES, defaultModel, findEngine, isKnownModel } from "@/server/kit-instagram/lib/cardnews/ai/models";
import { openAIGenerationParams } from "@/kits/shared/ai/openai-request-params";

// 2026-12-05 주인님 답: 카드뉴스 자체 목록에도 GPT-6.2 두 개를 맨 위에 최신순으로, 기본값은 그대로.
describe("카드뉴스 모델 목록 GPT-6.2(2026-12-05)", () => {
  it("OpenAI 목록 맨 위 Astra·Sol, 기존 네 개는 그대로 뒤에", () => {
    expect(findEngine("openai")!.models.map((m) => [m.value, m.label, m.lifecycle])).toEqual([
      ["gpt-6.2-astra", "GPT-6.2 Astra (최상위)", "stable"],
      ["gpt-6.2-sol", "GPT-6.2 Sol (일상용)", "stable"],
      ["gpt-4.1", "GPT-4.1 (기본 추천)", "stable"],
      ["gpt-6-luna", "GPT-6 Luna (가성비)", "stable"],
      ["gpt-6-sol", "GPT-6 Sol (균형형)", "stable"],
      ["gpt-4o-mini", "GPT-4o mini (빠르고 저렴)", "stable"],
    ]);
  });

  it("기본값: OpenAI·Anthropic은 그대로, Gemini는 gemini-4-hydrogen(주인님 12-05 결정)", () => {
    expect(defaultModel("openai")).toBe("gpt-4.1");
    expect(defaultModel("gemini")).toBe("gemini-4-hydrogen");
    expect(defaultModel("anthropic")).toBe("claude-sonnet-5");
  });

  it("서버 허용 목록이 새 모델을 받고, 옛 이름도 계속 받음", () => {
    for (const v of ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-sol", "gpt-4.1"]) expect(isKnownModel("openai", v)).toBe(true);
    expect(isKnownModel("openai", "gpt-6.2")).toBe(false);
    expect(isKnownModel("gemini", "gpt-6.2-astra")).toBe(false);
  });

  it("모델 이름이 겹치지 않고, GPT-6.2는 추론 모델 규칙으로 요청", () => {
    for (const e of AI_ENGINES) expect(new Set(e.models.map((m) => m.value)).size).toBe(e.models.length);
    for (const v of ["gpt-6.2-astra", "gpt-6.2-sol"]) expect(openAIGenerationParams(v, { temperature: 0.8 }).temperature).toBeUndefined();
  });
});
