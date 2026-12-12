import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const KEY = "sk-test-0123456789abcdefghijklmnop";

vi.mock("@/server/ai/preferences", () => ({
  loadAiPreferencesFor: vi.fn(async () => ({ provider: "openai", models: { openai: "gpt-6.2-sol", anthropic: "claude-sonnet-5", gemini: "gemini-4-hydrogen" } })),
}));
vi.mock("@/server/distribution/api-keys/service", () => ({ readOperatorApiKey: vi.fn(async () => KEY) }));
vi.mock("@/server/member-channels/service", () => ({ readKeyForOwner: vi.fn(async () => KEY) }));

import { SecretToken } from "@/server/distribution/connections/crypto";
import { AI_ENDPOINTS, ensureJsonWord, generateContentJson, RESPONSES_JSON_HINT, type AiHttpDeps } from "@/server/ai/content-json";
import { generateOperatorJson } from "@/kits/threads/lib/ai/operatorJson";
import { generateContentJson as generateBlogContentJson } from "@/app/admin/automation/blog/_utils/ai/contentJson";

// 2026-12-06 운영 원문: "Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'."
// gpt-6.2-sol이 Chat에서 거절되면 Responses로 넘어가는데, 지시문(JSON 낱말 포함)은 instructions로만 가서 input에 json이 없었다.

const CHAT_REFUSED = { status: 400, body: { error: { message: "This model is only supported in v1/responses" } } };
const RESPONSES_OK = { status: 200, body: { output: [{ content: [{ type: "output_text", text: '{"candidates":[]}' }] }], status: "completed" } };

type Call = { url: string; body: Record<string, unknown> };
function mockHttp(replies: Array<{ status: number; body: unknown }>) {
  const calls: Call[] = [];
  const queue = [...replies];
  const http: AiHttpDeps = {
    fetch: vi.fn<AiHttpDeps["fetch"]>(async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      const next = queue.shift();
      if (!next) throw new Error("network");
      return new Response(JSON.stringify(next.body), { status: next.status });
    }),
  };
  return { http, calls };
}
const input = (user: string, system = "너는 도우미야. 반드시 JSON만 출력해.") => ({
  provider: "openai" as const, apiKey: new SecretToken(KEY), model: "gpt-6.2-sol", system, user,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ensureJsonWord", () => {
  it("json 낱말이 없으면 끝에 한 줄을 붙인다", () => {
    expect(ensureJsonWord("후보를 만들어줘")).toBe(`후보를 만들어줘\n\n${RESPONSES_JSON_HINT}`);
    expect(RESPONSES_JSON_HINT).toMatch(/json/i);
  });

  it("이미 있으면(대소문자 무관) 그대로 둔다 — 중복 없음", () => {
    for (const s of ["JSON으로 줘", "json only", "Json 객체", '{"json": true}']) expect(ensureJsonWord(s)).toBe(s);
  });

  it("두 번 거쳐도 한 번만 붙는다", () => {
    expect(ensureJsonWord(ensureJsonWord("글"))).toBe(ensureJsonWord("글"));
  });
});

describe("공용 모듈 Responses 본문", () => {
  it("Chat 거절 뒤 Responses: input에 json 한 줄, instructions는 그대로", async () => {
    const { http, calls } = mockHttp([CHAT_REFUSED, RESPONSES_OK]);
    const r = await generateContentJson(http, input("아래 자료로 후보를 만들어줘"));
    expect(r).toMatchObject({ ok: true, endpoint: "responses" });
    expect(calls.map((c) => c.url)).toEqual([AI_ENDPOINTS.openaiChat, AI_ENDPOINTS.openaiResponses]);
    const res = calls[1]!.body;
    expect(res.input).toBe(`아래 자료로 후보를 만들어줘\n\n${RESPONSES_JSON_HINT}`);
    expect(String(res.input)).toMatch(/json/i);
    expect(res.instructions).toBe("너는 도우미야. 반드시 JSON만 출력해.");
    expect(res.text).toEqual({ format: { type: "json_object" } });
  });

  it("사용자 글에 이미 JSON이 있으면 input은 원문 그대로", async () => {
    const { http, calls } = mockHttp([CHAT_REFUSED, RESPONSES_OK]);
    await generateContentJson(http, input("JSON으로 후보를 줘"));
    expect(calls[1]!.body.input).toBe("JSON으로 후보를 줘");
  });

  it("Chat 본문의 user 메시지는 바꾸지 않는다(Chat은 system의 JSON으로 충분)", async () => {
    const { http, calls } = mockHttp([{ status: 200, body: { choices: [{ message: { content: '{"a":1}' }, finish_reason: "stop" }] } }]);
    await generateContentJson(http, { ...input("후보를 만들어줘"), model: "gpt-4.1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.messages).toEqual([
      { role: "system", content: "너는 도우미야. 반드시 JSON만 출력해." },
      { role: "user", content: "후보를 만들어줘" },
    ]);
  });
});

describe("부르는 쪽(쓰레드·블로그)이 Responses로 넘어갈 때", () => {
  const stub = () => {
    const bodies: Array<Record<string, unknown>> = [];
    const queue = [CHAT_REFUSED, RESPONSES_OK];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      const next = queue.shift()!;
      return new Response(JSON.stringify(next.body), { status: next.status });
    }));
    return bodies;
  };

  it("쓰레드 정리 단계: 사용자 글에 json이 없어도 Responses input에 들어간다", async () => {
    const bodies = stub();
    const out = await generateOperatorJson("actor-1", "각 후보는 JSON 객체입니다.", "아래 원본 자료로 Threads 게시글 주제 후보를 최대 5개 만들어줘.\n\n자료");
    expect(out).toEqual({ candidates: [] });
    expect(bodies).toHaveLength(2);
    expect(String(bodies[1]!.input)).toMatch(/json/i);
    expect(String(bodies[1]!.input).endsWith(RESPONSES_JSON_HINT)).toBe(true);
  });

  it("블로그 글 생성도 같은 공용 경로라 함께 해결된다", async () => {
    const bodies = stub();
    await generateBlogContentJson({ provider: "openai", apiKey: KEY, model: "gpt-6.2-sol", system: "JSON만", user: "글을 써줘" });
    expect(String(bodies[1]!.input)).toBe(`글을 써줘\n\n${RESPONSES_JSON_HINT}`);
  });
});
