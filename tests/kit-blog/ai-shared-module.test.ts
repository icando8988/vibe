/**
 * 블로그 키트 AI 모듈 → 사이트 공용 AI 모듈 교체(CC-BACKEND-01, 2026-12-04). 실제 공급사 호출 0(fetch 모의, 가짜 키).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { generateContentJson } from "@/app/admin/automation/blog/_utils/ai/contentJson";
import * as blogModels from "@/app/admin/automation/blog/_utils/ai/contentModels";
import { youtubeRequest } from "@/app/admin/automation/blog/_utils/ai/youtubeData";
import * as blogParams from "@/app/admin/automation/blog/_utils/ai/openaiRequestParams";
import * as shared from "@/kits/shared/ai/content-models";
import * as sharedParams from "@/kits/shared/ai/openai-request-params";

const KEY = "test-key-not-real-0000000000000000";
type Call = { url: string; init: RequestInit };
function mockFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }));
  return calls;
}
const ARGS = { apiKey: KEY, model: "", system: "시스템", user: "사용자" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("글 생성 함수(공용 호출로 교체)", () => {
  it("Gemini: 키는 머리글로만, 주소에 키 없음, JSON 응답 설정, 결과를 객체로", async () => {
    const calls = mockFetch(200, { candidates: [{ content: { parts: [{ text: '{"title":"제목"}' }] }, finishReason: "STOP" }] });
    expect(await generateContentJson({ ...ARGS, provider: "gemini", model: "gemini-3.5-flash" })).toEqual({ title: "제목" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.url).not.toContain("key=");
    expect(new Headers(calls[0]!.init.headers).get("x-goog-api-key")).toBe(KEY);
    expect(JSON.parse(String(calls[0]!.init.body)).generationConfig.responseMimeType).toBe("application/json");
    expect(calls[0]!.init.redirect).toBe("error");
  });

  it("OpenAI: 원본과 같은 json_object·온도 0.65(GPT-4 계열), 키는 Bearer 머리글", async () => {
    const calls = mockFetch(200, { choices: [{ message: { content: '```json\n{"a":1}\n```' }, finish_reason: "stop" }] });
    expect(await generateContentJson({ ...ARGS, provider: "openai", model: "gpt-4.1" })).toEqual({ a: 1 });
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ model: "gpt-4.1", response_format: { type: "json_object" }, temperature: 0.65 });
    expect(new Headers(calls[0]!.init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
  });

  it("Claude: max_tokens 12000, x-api-key 머리글", async () => {
    const calls = mockFetch(200, { content: [{ type: "text", text: '{"b":2}' }], stop_reason: "end_turn" });
    expect(await generateContentJson({ ...ARGS, provider: "anthropic", model: "claude-haiku-4-5-20251001" })).toEqual({ b: 2 });
    expect(JSON.parse(String(calls[0]!.init.body)).max_tokens).toBe(12000);
    expect(new Headers(calls[0]!.init.headers).get("x-api-key")).toBe(KEY);
  });

  it("실패하면 Error를 던지되 공급사 응답 원문·키는 메시지에 없다", async () => {
    mockFetch(401, `{"error":{"message":"bad key ${KEY} secret-detail"}}`);
    const err = await generateContentJson({ ...ARGS, provider: "openai", model: "gpt-4.1" }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("OpenAI 글 생성 요청에 실패했습니다 (401)");
    expect(err.message).toContain("API 키를 확인해 주세요");
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain("secret-detail");
  });

  it("JSON이 아니면 Error, 모델 이름이 이상하면 호출하지 않고 Error", async () => {
    mockFetch(200, { choices: [{ message: { content: "그냥 글" }, finish_reason: "stop" }] });
    await expect(generateContentJson({ ...ARGS, provider: "openai", model: "gpt-4.1" })).rejects.toThrow("JSON으로 반환하지 않았습니다");
    const calls = mockFetch(200, {});
    await expect(generateContentJson({ ...ARGS, provider: "gemini", model: "../x?key=1" })).rejects.toThrow("모델 이름이 올바르지 않습니다");
    expect(calls).toHaveLength(0);
  });
});

describe("모델 목록(공용 목록 사용, 블로그 기본값 유지)", () => {
  it("목록·이름표·이미지 모델은 공용 것과 같은 객체", () => {
    expect(blogModels.CONTENT_MODEL_OPTIONS).toBe(shared.CONTENT_MODEL_OPTIONS);
    expect(blogModels.IMAGE_MODEL_OPTIONS).toBe(shared.IMAGE_MODEL_OPTIONS);
    expect(blogModels.CONTENT_PROVIDER_LABELS).toBe(shared.CONTENT_PROVIDER_LABELS);
    expect(blogParams.openAIGenerationParams).toBe(sharedParams.openAIGenerationParams);
  });

  it("기본 모델은 블로그 원본 그대로(2026-10-01 주인님 지시), Gemini만 hydrogen(12-05 주인님 결정), 공용 기본과 다르다", () => {
    expect(blogModels.DEFAULT_CONTENT_PROVIDER).toBe("openai");
    expect(blogModels.getDefaultContentModel("openai")).toBe("gpt-4.1");
    expect(blogModels.getDefaultContentModel("anthropic")).toBe("claude-haiku-4-5-20251001");
    expect(blogModels.getDefaultContentModel("gemini")).toBe("gemini-4-hydrogen");
    expect(blogModels.getDefaultContentModel("gemini")).toBe(shared.getDefaultContentModel("gemini"));
    expect(shared.getDefaultContentModel("openai")).not.toBe("gpt-4.1");
  });

  it.each([
    ["openai", "gpt-5", "gpt-5.6-sol"], // 종료 모델 → 공식 대체
    ["gemini", "gemini-2.5-pro", "gemini-3.8-flash"],
    ["openai", "gpt-4o", "gpt-4o"],
    ["openai", "claude-opus-5", "gpt-4.1"], // 다른 공급자 모델 → 블로그 기본
    ["anthropic", "없는모델", "claude-haiku-4-5-20251001"],
    ["gemini", null, "gemini-4-hydrogen"],
    ["gemini", "gemini-3.5-flash", "gemini-3.5-flash"], // 저장된 선택은 그대로
  ] as const)("resolveContentModel(%s, %s) → %s", (p, v, want) => {
    expect(blogModels.resolveContentModel(p, v)).toBe(want);
  });

  it("이미지 장수 규칙은 블로그에 그대로", () => {
    expect([blogModels.MIN_IMAGE_COUNT, blogModels.DEFAULT_IMAGE_COUNT, blogModels.MAX_IMAGE_COUNT]).toEqual([1, 3, 5]);
    expect(blogModels.resolveImageCount("9")).toBe(5);
  });
});

it("블로그 설정의 AI 키 버튼은 사이트 키 화면의 'API 키' 칸(#cn-keys)으로 간다", () => {
  const src = readFileSync("src/app/admin/automation/blog/settings/page.tsx", "utf8");
  expect(src).toContain('href="/admin/distribution/connections#cn-keys"');
});

describe("Google API 키는 주소에 붙이지 않는다(Tester 블로그 R2 AI 검수 결함 1)", () => {
  const ROOTS = ["src/app/admin/automation/blog", "src/app/api/automation/blog", "extension/blog-kit"];
  const files = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx|js|mjs)$/.test(e.name) ? [join(dir, e.name)] : []))
      : [];

  it("블로그 소스 전체에 ?key= / &key= / searchParams key 0건", () => {
    const hits = ROOTS.flatMap(files).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((line, i) => ({ f, i: i + 1, line }))
        .filter(({ line }) => !/^\s*(\/\/|\*)/.test(line) && (/[?&]key=/.test(line) || /searchParams\.(set|append)\(\s*["']key["']/.test(line))),
    );
    expect(hits).toEqual([]);
  });

  it("YouTube 호출은 키를 x-goog-api-key 머리글로만 보낸다", async () => {
    const calls: Call[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await youtubeRequest("videos", { part: "id", id: "abc" }, KEY, { fetchImpl: fetchImpl as unknown as typeof fetch, retries: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.url).not.toMatch(/[?&]key=/);
    expect(new Headers(calls[0]!.init.headers).get("x-goog-api-key")).toBe(KEY);
  });
});
