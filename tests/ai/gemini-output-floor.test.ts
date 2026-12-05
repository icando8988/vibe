import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { readFileSync } from "node:fs";
import { SecretToken } from "@/server/distribution/connections/crypto";
import { GEMINI_MIN_OUTPUT_TOKENS, generateContentJson, type AiHttpDeps } from "@/server/ai/content-json";
import { requestChatJson } from "@/server/distribution/generation/openai-chat";
import { parseGeneratedOutput } from "@/server/distribution/generation/output";

/**
 * Gemini 답 길이 한도 최소값·잘림 안내(IT12master msg_c50df3d8c4bb, Tester 지적, CC-BACKEND-01 2026-12-05).
 * 근거: 공식 thinking 안내 — 한도는 생각 토큰 포함, 낮으면 잘리거나 빈 답. 실호출 없음(가짜 응답).
 */
const KEY = "test-key-0123456789abcdefghijklmnop";
type Call = { url: string; init: RequestInit };
function mockHttp(responses: Array<{ status: number; body: unknown }>): { http: AiHttpDeps; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  return {
    calls,
    http: {
      fetch: vi.fn<AiHttpDeps["fetch"]>(async (url, init) => {
        calls.push({ url, init });
        const next = queue.shift();
        if (!next) throw new Error("network");
        return new Response(JSON.stringify(next.body), { status: next.status });
      }),
    },
  };
}
const sent = (c: Call) => JSON.parse(String(c.init.body)) as { generationConfig?: Record<string, unknown>; max_output_tokens?: number };
const ok = { candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: "STOP" }] };
const input = (provider: "openai" | "anthropic" | "gemini", model: string, maxTokens?: number) => ({
  provider, apiKey: new SecretToken(KEY), model, system: "S", user: "U", ...(maxTokens ? { maxTokens } : {}),
});

describe("Gemini 답 길이 한도 최소값", () => {
  it("최소값은 공식 권장 32,768", () => {
    expect(GEMINI_MIN_OUTPUT_TOKENS).toBe(32_768);
  });
  it.each([
    ["gemini-4-hydrogen", 1_256, 32_768], // 쓰레드 초안 한도 → 최소값으로
    ["gemini-3.8-flash", 3_000, 32_768], // 원문 생성 한도
    ["gemini-4-neon", 40_000, 40_000], // 더 크면 그대로
  ] as const)("%s maxTokens %s → maxOutputTokens %s", async (model, maxTokens, want) => {
    const { http, calls } = mockHttp([{ status: 200, body: ok }]);
    expect((await generateContentJson(http, input("gemini", model, maxTokens))).ok).toBe(true);
    expect(sent(calls[0]!).generationConfig).toMatchObject({ responseMimeType: "application/json", maxOutputTokens: want });
  });
  it("한도를 안 주면 maxOutputTokens를 보내지 않는다(공식 기본 65,536)", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: ok }]);
    await generateContentJson(http, input("gemini", "gemini-4-hydrogen"));
    expect(sent(calls[0]!).generationConfig).not.toHaveProperty("maxOutputTokens");
  });
  it("생각 설정·temperature 밖 값은 보내지 않는다(Gemini 4 minimal 거절·범위 밖 400 회피)", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: ok }]);
    await generateContentJson(http, { ...input("gemini", "gemini-4-hydrogen", 1_256), temperature: 0.7 });
    const cfg = sent(calls[0]!).generationConfig ?? {};
    expect(cfg).not.toHaveProperty("thinkingConfig");
    expect(cfg.temperature === undefined || (typeof cfg.temperature === "number" && cfg.temperature >= 0 && cfg.temperature <= 2)).toBe(true);
  });
});

describe("Gemini 잘림: 글자 없이 MAX_TOKENS면 truncated", () => {
  it("빈 답 + MAX_TOKENS → truncated, 빈 답 + 다른 이유 → bad_response", async () => {
    const empty = (finishReason: string) => ({ candidates: [{ content: { parts: [] }, finishReason }] });
    const a = mockHttp([{ status: 200, body: empty("MAX_TOKENS") }]);
    expect(await generateContentJson(a.http, input("gemini", "gemini-4-hydrogen", 1_256))).toEqual({ ok: false, code: "truncated", httpStatus: 200 });
    const b = mockHttp([{ status: 200, body: empty("SAFETY") }]);
    expect(await generateContentJson(b.http, input("gemini", "gemini-4-hydrogen", 1_256))).toEqual({ ok: false, code: "bad_response", httpStatus: 200 });
  });
  it("글자가 있고 MAX_TOKENS면 그대로 돌려준다(호출부가 잘림으로 처리)", async () => {
    const { http } = mockHttp([{ status: 200, body: { candidates: [{ content: { parts: [{ text: '{"a":' }] }, finishReason: "MAX_TOKENS" }] } }]);
    expect(await generateContentJson(http, input("gemini", "gemini-4-hydrogen", 1_256))).toMatchObject({ ok: true, finishReason: "MAX_TOKENS" });
  });
});

describe("배포 생성: 잘림은 '응답이 길이 제한으로 잘림'(finish_length)으로", () => {
  const messages = [{ role: "system" as const, content: "S" }, { role: "user" as const, content: "U" }];
  it("truncated → ok + finishReason length → 출력 검사 finish_length", async () => {
    const { http } = mockHttp([{ status: 200, body: { candidates: [{ content: { parts: [] }, finishReason: "MAX_TOKENS" }] } }]);
    const r = await requestChatJson(http, { provider: "gemini", apiKey: new SecretToken(KEY), model: "gemini-4-hydrogen", messages, maxTokens: 1_256 });
    expect(r).toEqual({ ok: true, content: "", finishReason: "length" });
    if (!r.ok) throw new Error("unreachable");
    expect(parseGeneratedOutput("threads", r.content, { finishReason: r.finishReason, sourceBody: "원문" })).toEqual({ ok: false, reasons: ["finish_length"] });
  });
  it("다른 오류 코드는 예전처럼 공급자 오류", async () => {
    const { http } = mockHttp([{ status: 429, body: {} }]);
    expect(await requestChatJson(http, { provider: "gemini", apiKey: new SecretToken(KEY), model: "gemini-4-hydrogen", messages, maxTokens: 1_256 })).toMatchObject({ ok: false, code: "rate_limited" });
  });
});

describe("OpenAI·Anthropic 한도 계산은 그대로", () => {
  it("Anthropic max_tokens는 받은 값 그대로(최소값은 Gemini만)", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: { content: [{ type: "text", text: '{"a":1}' }], stop_reason: "end_turn" } }]);
    await generateContentJson(http, input("anthropic", "claude-sonnet-5", 1_256));
    expect((sent(calls[0]!) as { max_tokens?: number }).max_tokens).toBe(1_256);
  });
});

describe("쉬운 말 안내", () => {
  it("블로그 오류 문구 표와 쓰레드 키트에 잘림 안내", () => {
    expect(readFileSync("src/app/admin/automation/blog/_utils/ai/contentJson.ts", "utf8")).toContain("truncated: '답이 길이 한도에서 끊겼습니다");
    const t = readFileSync("src/kits/threads/lib/ai/operatorJson.ts", "utf8");
    expect(t).toContain('result.code === "truncated"');
    expect(t).toContain("AI 답이 길이 한도에서 잘렸습니다.");
  });
});
