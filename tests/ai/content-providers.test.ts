import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SecretToken } from "@/server/distribution/connections/crypto";
import { AI_ENDPOINTS, generateContentJson, parseContentJson, type AiHttpDeps } from "@/server/ai/content-json";
import {
  CONTENT_MODEL_OPTIONS,
  CONTENT_MODELS_VERIFIED_AT,
  CONTENT_PROVIDERS,
  getContentModels,
  getDefaultContentModel,
  resolveContentModel,
} from "@/kits/shared/ai/content-models";

const KEY = "sk-test-0123456789abcdefghijklmnop";
type Call = { url: string; init: RequestInit };

function mockHttp(responses: Array<{ status: number; body: unknown } | "throw">): { http: AiHttpDeps; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  const http: AiHttpDeps = {
    fetch: vi.fn<AiHttpDeps["fetch"]>(async (url, init) => {
      calls.push({ url, init });
      const next = queue.shift();
      if (!next || next === "throw") throw new Error("network");
      return new Response(typeof next.body === "string" ? next.body : JSON.stringify(next.body), { status: next.status });
    }),
  };
  return { http, calls };
}
const body = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;
const headers = (c: Call) => c.init.headers as Record<string, string>;
const input = (provider: "openai" | "anthropic" | "gemini", model: string) => ({ provider, apiKey: new SecretToken(KEY), model, system: "S", user: "U" });

describe("모델 목록", () => {
  it("확인 날짜·공급자 셋·공급자 안 최신순(rank 오름차순)", () => {
    expect(CONTENT_MODELS_VERIFIED_AT).toBe("2026-12-05");
    expect([...CONTENT_PROVIDERS]).toEqual(["openai", "anthropic", "gemini"]);
    for (const p of CONTENT_PROVIDERS) {
      const ranks = getContentModels(p).map((m) => m.rank);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      expect(new Set(ranks).size).toBe(ranks.length);
    }
    expect(new Set(CONTENT_MODEL_OPTIONS.map((m) => m.value)).size).toBe(CONTENT_MODEL_OPTIONS.length);
  });

  it("기본값은 맨 위 stable, Preview는 절대 기본값이 아님", () => {
    expect(getDefaultContentModel("openai")).toBe("gpt-6.2-astra");
    expect(getDefaultContentModel("anthropic")).toBe("claude-fable-5");
    expect(getDefaultContentModel("gemini")).toBe("gemini-4-hydrogen"); // 주인님 12-05 결정(맨 위 stable과 같음)
    for (const p of CONTENT_PROVIDERS) expect(CONTENT_MODEL_OPTIONS.find((m) => m.value === getDefaultContentModel(p))?.lifecycle).toBe("stable");
  });

  it("옛 이름은 대체 모델로, 다른 공급자·모르는 이름은 그 공급자 기본으로", () => {
    expect(resolveContentModel("openai", "gpt-5")).toBe("gpt-5.6-sol");
    expect(resolveContentModel("gemini", "gemini-2.5-pro")).toBe("gemini-3.8-flash");
    expect(resolveContentModel("openai", "claude-opus-5")).toBe("gpt-6.2-astra");
    expect(resolveContentModel("anthropic", "없는-모델")).toBe("claude-fable-5");
    expect(resolveContentModel("gemini", "gemini-3.1-pro-preview")).toBe("gemini-3.1-pro-preview");
  });
});

describe("공급자 호출(모의 응답, 실호출 0)", () => {
  it("OpenAI Chat: 주소·Bearer 머리글·JSON 형식, GPT-4 계열은 temperature 있음", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: { choices: [{ message: { content: '{"a":1}' }, finish_reason: "stop" }] } }]);
    const r = await generateContentJson(http, { ...input("openai", "gpt-4.1"), maxTokens: 500 });
    expect(r).toEqual({ ok: true, text: '{"a":1}', finishReason: "stop", endpoint: "chat-completions" });
    expect(calls[0]!.url).toBe(AI_ENDPOINTS.openaiChat);
    expect(headers(calls[0]!).Authorization).toBe(`Bearer ${KEY}`);
    expect(body(calls[0]!)).toMatchObject({ model: "gpt-4.1", response_format: { type: "json_object" }, temperature: 0.65, max_tokens: 500 });
    expect(calls[0]!.init.redirect).toBe("error");
  });

  it("OpenAI 추론 모델은 temperature를 빼고 max_completion_tokens(최소 4000)", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: { choices: [{ message: { content: "{}" } }] } }]);
    await generateContentJson(http, { ...input("openai", "gpt-6.1-sol"), maxTokens: 500 });
    const b = body(calls[0]!);
    expect(b.temperature).toBeUndefined();
    expect(b.max_tokens).toBeUndefined();
    expect(b.max_completion_tokens).toBe(4000);
  });

  it("OpenAI Chat이 'Responses API' 안내로 거절하면 Responses로 한 번만 다시", async () => {
    const { http, calls } = mockHttp([
      { status: 400, body: { error: { message: "This model is only supported in v1/responses" } } },
      { status: 200, body: { output: [{ content: [{ type: "output_text", text: '{"b":2}' }] }], status: "completed" } },
    ]);
    const r = await generateContentJson(http, input("openai", "gpt-6-astra"));
    expect(r).toMatchObject({ ok: true, text: '{"b":2}', endpoint: "responses" });
    expect(calls.map((c) => c.url)).toEqual([AI_ENDPOINTS.openaiChat, AI_ENDPOINTS.openaiResponses]);
  });

  it("다른 400은 다시 보내지 않고 rejected", async () => {
    const { http, calls } = mockHttp([{ status: 400, body: { error: { message: "bad request" } } }]);
    expect(await generateContentJson(http, input("openai", "gpt-4.1"))).toEqual({ ok: false, code: "rejected", httpStatus: 400, detail: "bad request" });
    expect(calls).toHaveLength(1);
  });

  it("Anthropic: messages 주소·x-api-key·버전 머리글·max_tokens 12000", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: { content: [{ type: "text", text: '{"c":3}' }], stop_reason: "end_turn" } }]);
    const r = await generateContentJson(http, input("anthropic", "claude-fable-5"));
    expect(r).toEqual({ ok: true, text: '{"c":3}', finishReason: "end_turn", endpoint: "messages" });
    expect(calls[0]!.url).toBe(AI_ENDPOINTS.anthropicMessages);
    expect(headers(calls[0]!)).toMatchObject({ "x-api-key": KEY, "anthropic-version": "2023-06-01" });
    expect(body(calls[0]!)).toMatchObject({ model: "claude-fable-5", max_tokens: 12000, system: "S" });
  });

  it("Gemini: 키는 머리글로만, 주소·본문에 키 없음", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: { candidates: [{ content: { parts: [{ text: '{"d":4}' }] }, finishReason: "STOP" }] } }]);
    const r = await generateContentJson(http, input("gemini", "gemini-3.8-flash"));
    expect(r).toEqual({ ok: true, text: '{"d":4}', finishReason: "STOP", endpoint: "generate-content" });
    expect(calls[0]!.url).toBe(`${AI_ENDPOINTS.geminiBase}/gemini-3.8-flash:generateContent`);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.url).not.toContain("key=");
    expect(String(calls[0]!.init.body)).not.toContain(KEY);
    expect(headers(calls[0]!)["x-goog-api-key"]).toBe(KEY);
  });

  it.each([
    [401, "auth"],
    [403, "auth"],
    [429, "rate_limited"],
    [503, "http_5xx"],
  ] as const)("HTTP %s → %s, 공급자 오류 원문·키는 결과에 없음", async (status, code) => {
    for (const p of ["openai", "anthropic", "gemini"] as const) {
      const { http } = mockHttp([{ status, body: { error: { message: `leak ${KEY}` } } }]);
      const r = await generateContentJson(http, input(p, p === "openai" ? "gpt-4.1" : p === "anthropic" ? "claude-sonnet-5" : "gemini-3.6-flash"));
      expect(r).toEqual({ ok: false, code, httpStatus: status });
      expect(JSON.stringify(r)).not.toContain(KEY);
    }
  });

  it("네트워크 오류 network, 시간 초과 timeout, 빈 응답 bad_response, 이상한 모델 이름은 호출 없이 bad_model", async () => {
    let m = mockHttp(["throw"]);
    expect(await generateContentJson(m.http, input("anthropic", "claude-opus-5"))).toEqual({ ok: false, code: "network", httpStatus: null });
    const slow: AiHttpDeps = {
      timeoutMs: 5,
      fetch: (_u, init) => new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))),
    };
    expect(await generateContentJson(slow, input("gemini", "gemini-3.7-flash"))).toEqual({ ok: false, code: "timeout", httpStatus: null });
    m = mockHttp([{ status: 200, body: { choices: [{ message: { content: "  " } }] } }]);
    expect(await generateContentJson(m.http, input("openai", "gpt-4o"))).toEqual({ ok: false, code: "bad_response", httpStatus: 200 });
    m = mockHttp([]);
    expect(await generateContentJson(m.http, input("gemini", "../x?key=1"))).toEqual({ ok: false, code: "bad_model", httpStatus: null });
    expect(m.calls).toHaveLength(0);
  });

  it("parseContentJson: 울타리 제거, 배열·잘못된 JSON은 null", () => {
    expect(parseContentJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseContentJson("[1]")).toBeNull();
    expect(parseContentJson("{oops")).toBeNull();
  });
});
