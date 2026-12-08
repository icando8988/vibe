/**
 * Perplexity 검색이 2026-09-27 끝난 옛 Sonar 주소(/chat/completions) 대신 Agent API(/v1/responses)를 부르는지,
 * 응답 글자를 바르게 꺼내는지, 세 키트가 모두 공용 호출을 쓰는지 확인한다. 실제 Perplexity는 부르지 않는다.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PERPLEXITY_RESPONSES_URL, callPerplexityAgent, extractPerplexityText } from "@/server/ai/perplexity-agent";

const ROOT = join(__dirname, "..", "..");
const KIT_FILES = [
  "src/kits/threads/lib/ai/collector.ts",
  "src/server/kit-instagram/lib/ai/collector.ts",
  "src/app/admin/automation/blog/_utils/ai/collector.ts",
];

const okResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("Perplexity Agent API 호출", () => {
  it("새 주소로 effort·instructions·input·웹 검색 도구를 보낸다", async () => {
    const fetchImpl = vi.fn(async () =>
      okResponse({ output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: " 답 " }] }] }),
    );
    const text = await callPerplexityAgent({ apiKey: "test-key", instructions: "지시", input: "주제: 러닝", fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(text).toBe("답");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(PERPLEXITY_RESPONSES_URL);
    expect(url).toBe("https://api.perplexity.ai/v1/responses");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({ effort: "fast", instructions: "지시", input: "주제: 러닝", tools: [{ type: "web_search" }] });
    expect(body).not.toHaveProperty("messages");
    expect(body).not.toHaveProperty("model");
  });

  it("실패 응답은 상태와 본문을 담아 알린다", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"x"}', { status: 401 }));
    await expect(callPerplexityAgent({ apiKey: "k", instructions: "a", input: "b", fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(
      'Perplexity 검색 요청이 실패했습니다. (401) {"error":"x"}',
    );
  });

  it("답 글자가 없으면 빈 응답 오류", async () => {
    const fetchImpl = vi.fn(async () => okResponse({ output: [{ type: "search_results", results: [] }] }));
    await expect(callPerplexityAgent({ apiKey: "k", instructions: "a", input: "b", fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(
      "Perplexity가 빈 응답을 반환했습니다.",
    );
  });
});

describe("응답 글자 꺼내기", () => {
  it("검색 결과 항목은 건너뛰고 message의 output_text만 잇는다", () => {
    expect(
      extractPerplexityText({
        status: "completed",
        output: [
          { type: "search_results", results: [{ url: "https://example.com" }] },
          { type: "message", content: [{ type: "output_text", text: "첫째 [1]" }, { type: "reasoning", text: "숨김" }, { type: "output_text", text: "둘째" }] },
        ],
      }),
    ).toBe("첫째 [1]\n둘째");
  });

  it("편의 값 output_text가 있으면 그것을 쓴다", () => {
    expect(extractPerplexityText({ output_text: " 바로 답 ", output: [] })).toBe("바로 답");
  });

  it("모양이 다르면 빈 글자", () => {
    expect(extractPerplexityText(null)).toBe("");
    expect(extractPerplexityText({ choices: [{ message: { content: "옛 모양" } }] })).toBe("");
  });
});

describe("세 키트가 공용 호출을 쓴다", () => {
  it.each(KIT_FILES)("%s: 옛 Sonar 주소가 없고 callPerplexityAgent를 부른다", (file) => {
    const src = readFileSync(join(ROOT, file), "utf8");
    expect(src).not.toContain("api.perplexity.ai/chat/completions");
    expect(src).not.toContain("sonar-pro");
    expect(src).toMatch(/callPerplexityAgent\(\{ apiKey, instructions: PERPLEXITY_SYSTEM_PROMPT, input: `주제: \$\{topic\}` \}\)/);
  });

  it("src 어디에도 옛 Perplexity 주소가 남지 않았다", () => {
    const files = (readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((p) => /\.(ts|tsx)$/.test(p));
    expect(files.length).toBeGreaterThan(100);
    const hits = files.filter((p) => /api\.perplexity\.ai\/(chat\/completions|v1\/sonar)/.test(readFileSync(join(ROOT, "src", p), "utf8")));
    expect(hits).toEqual([]);
    // src 전체 훑기: 시험용 DB 시험과 함께 돌면 5초를 넘길 수 있어 channel-release 링크 시험처럼 20초
  }, 20_000);
});
