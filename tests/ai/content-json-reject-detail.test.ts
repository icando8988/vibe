import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const KEY = "sk-proj-REALKEY0123456789abcdefghijklmnopqrstuv";

vi.mock("@/server/ai/preferences", () => ({
  loadAiPreferencesFor: vi.fn(async () => ({ provider: "openai", models: { openai: "gpt-6.2-sol", anthropic: "claude-sonnet-5", gemini: "gemini-4-hydrogen" } })),
}));
vi.mock("@/server/distribution/api-keys/service", () => ({ readOperatorApiKey: vi.fn(async () => KEY) }));
vi.mock("@/server/member-channels/service", () => ({ readKeyForOwner: vi.fn(async () => KEY) }));

import { SecretToken } from "@/server/distribution/connections/crypto";
import { AI_ENDPOINTS, describeAiFailure, generateContentJson, redactRejectDetail, REJECT_DETAIL_MAX, type AiHttpDeps } from "@/server/ai/content-json";
import { generateOperatorJson } from "@/kits/threads/lib/ai/operatorJson";
import { generateContentJson as generateBlogContentJson } from "@/app/admin/automation/blog/_utils/ai/contentJson";

type Reply = { status: number; body: unknown };
function mockHttp(replies: Reply[]) {
  const urls: string[] = [];
  const queue = [...replies];
  const http: AiHttpDeps = {
    fetch: vi.fn<AiHttpDeps["fetch"]>(async (url) => {
      urls.push(url);
      const next = queue.shift();
      if (!next) throw new Error("network");
      return new Response(typeof next.body === "string" ? next.body : JSON.stringify(next.body), { status: next.status });
    }),
  };
  return { http, urls };
}
const input = (model = "gpt-6.2-sol") => ({ provider: "openai" as const, apiKey: new SecretToken(KEY), model, system: "S JSON", user: "U" });
const openAiError = (message: string) => ({ error: { message, type: "invalid_request_error", code: null } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("거절 이유 가리기 redactRejectDetail", () => {
  it("OpenAI·Anthropic·Gemini 오류 JSON에서 message만 꺼낸다", () => {
    expect(redactRejectDetail(JSON.stringify(openAiError("The model `gpt-x` does not exist")))).toBe("The model `gpt-x` does not exist");
    expect(redactRejectDetail(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "max_tokens: too large" } }))).toBe("max_tokens: too large");
    expect(redactRejectDetail(JSON.stringify({ error: { code: 400, message: "Invalid JSON payload", status: "INVALID_ARGUMENT" } }))).toBe("Invalid JSON payload");
    expect(redactRejectDetail("plain text  reason\n here")).toBe("plain text reason here");
  });

  it("실제 키·sk-·pplx-·AIza·Bearer·긴 토큰 모양은 그대로 나가지 않는다", () => {
    const raw = JSON.stringify(openAiError(
      `bad ${KEY} and sk-other-abcdef123456 and pplx-abcdef123456 and AIzaSyA1234567890abcdef and Bearer abc.def.ghi and tok_${"x".repeat(40)}`,
    ));
    const out = redactRejectDetail(raw, new SecretToken(KEY));
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("REALKEY");
    expect(out).not.toContain("abcdef123456");
    expect(out).not.toContain("AIzaSyA1234567890");
    expect(out).not.toContain("abc.def.ghi");
    expect(out).not.toContain("x".repeat(32));
    expect(out).toContain("sk-***");
    expect(out).toContain("Bearer ***");
  });

  it("키를 넘기지 않아도 sk- 모양 키는 가린다", () => {
    expect(redactRejectDetail(`Incorrect key ${KEY}`)).not.toContain("REALKEY");
  });

  it(`${REJECT_DETAIL_MAX}자로 자른다`, () => {
    const out = redactRejectDetail("가".repeat(500));
    expect(out.length).toBe(REJECT_DETAIL_MAX + 1);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("공용 모듈 generateContentJson 거절 결과", () => {
  it("400 거절: 상태 코드와 가린 이유를 담는다", async () => {
    const { http } = mockHttp([{ status: 400, body: openAiError(`Invalid value for 'response_format' with ${KEY}`) }]);
    const r = await generateContentJson(http, input());
    expect(r).toMatchObject({ ok: false, code: "rejected", httpStatus: 400 });
    if (r.ok) throw new Error("unreachable");
    expect(r.detail).toContain("response_format");
    expect(JSON.stringify(r)).not.toContain("REALKEY");
  });

  it("404 모델 없음: 이유를 담는다", async () => {
    const { http } = mockHttp([{ status: 404, body: openAiError("The model `gpt-6.2-sol` does not exist or you do not have access to it.") }]);
    const r = await generateContentJson(http, input());
    expect(r).toEqual({ ok: false, code: "rejected", httpStatus: 404, detail: "The model `gpt-6.2-sol` does not exist or you do not have access to it." });
  });

  it("Responses로 넘어간 뒤 거절도 이유를 담는다", async () => {
    const { http, urls } = mockHttp([
      { status: 400, body: openAiError("This model is only supported in v1/responses") },
      { status: 400, body: openAiError("Invalid value for text.format") },
    ]);
    const r = await generateContentJson(http, input());
    expect(urls).toEqual([AI_ENDPOINTS.openaiChat, AI_ENDPOINTS.openaiResponses]);
    // 2026-12-06 제안 '나': 첫 Chat 거절 이유도 앞에 함께 싣는다
    expect(r).toEqual({
      ok: false,
      code: "rejected",
      httpStatus: 400,
      detail: "Chat 400: This model is only supported in v1/responses / Responses: Invalid value for text.format",
    });
  });

  it("넘어간 뒤 거절: Chat 이유의 키 모양도 가린다", async () => {
    const { http } = mockHttp([
      { status: 400, body: openAiError(`Unsupported parameter: 'n' for key ${KEY}`) },
      { status: 404, body: openAiError("The model `gpt-6.2-sol` does not exist") },
    ]);
    const r = await generateContentJson(http, input());
    expect(r).toMatchObject({ ok: false, code: "rejected", httpStatus: 404 });
    if (r.ok) throw new Error("unreachable");
    expect(r.detail).toMatch(/^Chat 400: Unsupported parameter: 'n' for key \*\*\* \/ Responses: The model `gpt-6.2-sol` does not exist$/);
    expect(JSON.stringify(r)).not.toContain("REALKEY");
  });

  it("넘어간 뒤 인증·한도·서버 오류면 Chat 이유도 싣지 않는다", async () => {
    for (const status of [401, 429, 500]) {
      const { http } = mockHttp([
        { status: 400, body: openAiError("Unsupported value: 'response_format'") },
        { status, body: openAiError(`leak ${KEY}`) },
      ]);
      const r = await generateContentJson(http, input());
      expect(r).not.toHaveProperty("detail");
      expect(JSON.stringify(r)).not.toContain(KEY);
    }
  });

  it("넘어간 뒤 성공하면 Chat 이유는 남기지 않는다", async () => {
    const { http } = mockHttp([
      { status: 400, body: openAiError("Unsupported value: 'response_format'") },
      { status: 200, body: { output: [{ content: [{ type: "output_text", text: '{"ok":1}' }] }], status: "completed" } },
    ]);
    expect(await generateContentJson(http, input())).toMatchObject({ ok: true, text: '{"ok":1}', endpoint: "responses" });
  });

  it("인증·한도·서버 오류에는 이유를 싣지 않는다(기존 규칙 유지)", async () => {
    for (const status of [401, 403, 429, 500]) {
      const { http } = mockHttp([{ status, body: openAiError(`leak ${KEY}`) }]);
      const r = await generateContentJson(http, input());
      expect(r).not.toHaveProperty("detail");
      expect(JSON.stringify(r)).not.toContain(KEY);
    }
  });

  it("본문이 비면 detail 없이 rejected", async () => {
    const { http } = mockHttp([{ status: 400, body: "" }]);
    expect(await generateContentJson(http, input())).toEqual({ ok: false, code: "rejected", httpStatus: 400 });
  });

  it("describeAiFailure 꼴", () => {
    expect(describeAiFailure({ code: "rejected", httpStatus: 400, detail: "bad" })).toBe("rejected 400: bad");
    expect(describeAiFailure({ code: "rejected", httpStatus: 400 })).toBe("rejected 400");
    expect(describeAiFailure({ code: "timeout", httpStatus: null })).toBe("timeout");
  });
});

describe("화면 오류 문구", () => {
  const stubFetch = (status: number, message: string) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(openAiError(message)), { status })));

  it("쓰레드 정리 단계: (rejected 400: 이유), 키는 가림", async () => {
    stubFetch(400, `Unsupported parameter: 'n' key=${KEY}`);
    const err = await generateOperatorJson("actor-1", "S JSON", "U").catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    // 'Unsupported'라 Responses로 넘어간 뒤 다시 거절 → Chat 이유와 Responses 이유를 함께 싣는다(제안 '나')
    expect(err.message).toContain("AI 생성 요청에 실패했습니다 (rejected 400: Chat 400: Unsupported parameter: 'n'");
    expect(err.message).toContain(" / Responses: Unsupported parameter: 'n'");
    expect(err.message).not.toContain("REALKEY");
  });

  it("쓰레드: 인증 오류는 원문 없이 (auth 401)", async () => {
    stubFetch(401, `Incorrect API key provided: ${KEY}`);
    const err = await generateOperatorJson("actor-1", "S JSON", "U").catch((e: unknown) => e as Error);
    expect(err.message).toBe("AI 생성 요청에 실패했습니다 (auth 401).");
  });

  it("블로그: 기존 문구 뒤에 공급사 안내를 덧붙이고 키는 가림", async () => {
    stubFetch(404, `The model \`gpt-6.2-sol\` does not exist ${KEY}`);
    const err = await generateBlogContentJson({ provider: "openai", apiKey: KEY, model: "gpt-6.2-sol", system: "S JSON", user: "U" }).catch((e: unknown) => e as Error);
    expect(err.message).toContain("글 생성 요청에 실패했습니다 (404): 요청이 거절됐습니다(모델·입력 확인). — 공급사 안내: The model `gpt-6.2-sol` does not exist");
    expect(err.message).not.toContain("REALKEY");
  });

  it("블로그: 한도 오류는 원문 없이 기존 문구 그대로", async () => {
    stubFetch(429, `slow down ${KEY}`);
    const err = await generateBlogContentJson({ provider: "openai", apiKey: KEY, model: "gpt-6.2-sol", system: "S JSON", user: "U" }).catch((e: unknown) => e as Error);
    expect(err.message).toMatch(/글 생성 요청에 실패했습니다 \(429\): 요청 한도를 넘었습니다\. 잠시 뒤 다시 시도해 주세요\.$/);
  });
});
