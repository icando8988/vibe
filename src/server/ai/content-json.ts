/**
 * 글 생성 공급자 3사(OpenAI·Anthropic·Gemini) JSON 호출 — 공용(세 키트·콘텐츠 배포).
 * 순수 모듈: process.env·저장소를 읽지 않고 키는 인자(SecretToken)로만 받는다. server-only 경계는 배선(runtime·service) 쪽에 둔다(기존 openai-chat.ts와 같음).
 * 원본: BUYLIFE 블로그 키트 v1.07 utils/ai/contentJson.ts. 흐름(공급자별 주소·본문, OpenAI Chat → 거절 시 Responses 한 번)은 그대로다.
 * 공용화에서 바꾼 것:
 * - fetch는 주입받는다(기본 fetch를 쓰지 않음 → 시험은 모의 응답만, 실호출 0). 시간 제한·redirect:error·no-store.
 * - Gemini 키는 주소 뒤 ?key= 대신 x-goog-api-key 머리글로 보낸다(접속 기록에 키가 남지 않게).
 * - 공급자 오류 원문은 버리고 code만 돌려준다(키·본문이 오류 문구로 새지 않게). 재시도는 Responses 한 번 외에 없다(과금 중복 방지).
 * - JSON 해석은 호출자가 한다(text 그대로 반환). 키트용 해석 도우미는 parseContentJson.
 */
import type { SecretToken } from "../distribution/connections/crypto";
import { openAIGenerationParams } from "@/kits/shared/ai/openai-request-params";
import type { ContentProvider } from "@/kits/shared/ai/content-models";

export const AI_ENDPOINTS = Object.freeze({
  openaiChat: "https://api.openai.com/v1/chat/completions",
  openaiResponses: "https://api.openai.com/v1/responses",
  anthropicMessages: "https://api.anthropic.com/v1/messages",
  geminiBase: "https://generativelanguage.googleapis.com/v1beta/models",
} as const);

const DEFAULT_TIMEOUT_MS = 60_000;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

export type AiHttpDeps = {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
};

export type AiErrorCode = "timeout" | "network" | "rate_limited" | "auth" | "rejected" | "http_5xx" | "bad_response" | "bad_model";

export type ContentJsonResult =
  | { ok: true; text: string; finishReason: string | null; endpoint: "chat-completions" | "responses" | "messages" | "generate-content" }
  | { ok: false; code: AiErrorCode; httpStatus: number | null };

export type ContentJsonInput = {
  provider: ContentProvider;
  apiKey: SecretToken;
  model: string;
  system: string;
  user: string;
  /** 출력 상한. 없으면 공급자 기본(Anthropic은 원본처럼 12000) */
  maxTokens?: number;
  /** GPT-4 계열에만 적용(추론 모델은 openAIGenerationParams가 뺀다). 원본 0.65 */
  temperature?: number;
};

type Fetched = { ok: true; status: number; body: unknown; text: string } | { ok: false; code: "timeout" | "network" };

async function send(http: AiHttpDeps, url: string, init: RequestInit): Promise<Fetched> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), http.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await http.fetch(url, { ...init, signal: ctrl.signal, cache: "no-store", redirect: "error" });
    let text = "";
    try {
      text = await res.text();
    } catch {
      text = "";
    }
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: true, status: res.status, body, text };
  } catch {
    return { ok: false, code: ctrl.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

function httpError(status: number): ContentJsonResult {
  if (status === 401 || status === 403) return { ok: false, code: "auth", httpStatus: status };
  if (status === 429) return { ok: false, code: "rate_limited", httpStatus: status };
  if (status >= 500) return { ok: false, code: "http_5xx", httpStatus: status };
  return { ok: false, code: "rejected", httpStatus: status };
}

const textOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function generateContentJson(http: AiHttpDeps, input: ContentJsonInput): Promise<ContentJsonResult> {
  const { provider, apiKey, model, system, user } = input;
  if (!MODEL_RE.test(model)) return { ok: false, code: "bad_model", httpStatus: null };

  if (provider === "anthropic") {
    const r = await send(http, AI_ENDPOINTS.anthropicMessages, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey.reveal(), "anthropic-version": "2023-06-01" },
      // 한국어 장문 + JSON이라 넉넉하게(원본 12000).
      body: JSON.stringify({ model, max_tokens: input.maxTokens ?? 12000, system, messages: [{ role: "user", content: user }] }),
    });
    if (!r.ok) return { ok: false, code: r.code, httpStatus: null };
    if (r.status < 200 || r.status >= 300) return httpError(r.status);
    const data = r.body as { content?: { type?: string; text?: string }[]; stop_reason?: unknown } | null;
    const text = textOrNull(data?.content?.filter((b) => b.type === "text").map((b) => b.text ?? "").join(""));
    if (!text) return { ok: false, code: "bad_response", httpStatus: r.status };
    return { ok: true, text, finishReason: typeof data?.stop_reason === "string" ? data.stop_reason : null, endpoint: "messages" };
  }

  if (provider === "gemini") {
    const r = await send(http, `${AI_ENDPOINTS.geminiBase}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey.reveal() },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: user }] }],
        systemInstruction: { parts: [{ text: system }] },
        generationConfig: { responseMimeType: "application/json", ...(input.maxTokens ? { maxOutputTokens: input.maxTokens } : {}) },
      }),
    });
    if (!r.ok) return { ok: false, code: r.code, httpStatus: null };
    if (r.status < 200 || r.status >= 300) return httpError(r.status);
    const data = r.body as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: unknown }[] } | null;
    const c = data?.candidates?.[0];
    const text = textOrNull(c?.content?.parts?.map((p) => p.text ?? "").join(""));
    if (!text) return { ok: false, code: "bad_response", httpStatus: r.status };
    return { ok: true, text, finishReason: typeof c?.finishReason === "string" ? c.finishReason : null, endpoint: "generate-content" };
  }

  // OpenAI Chat Completions. GPT-5 이상(추론형)은 temperature 기본값만 허용 → openAIGenerationParams가 뺀다.
  const r = await send(http, AI_ENDPOINTS.openaiChat, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey.reveal()}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      n: 1,
      ...openAIGenerationParams(model, { temperature: input.temperature ?? 0.65, maxTokens: input.maxTokens }),
    }),
  });
  if (!r.ok) return { ok: false, code: r.code, httpStatus: null };
  if (r.status < 200 || r.status >= 300) {
    // Chat Completions를 지원하지 않는 최신 모델은 Responses API로 한 번 더(원본 규칙 그대로).
    if ((r.status === 400 || r.status === 404) && /v1\/responses|responses api|not supported|unsupported/i.test(r.text)) {
      return openAIResponses(http, input);
    }
    return httpError(r.status);
  }
  const choice = (r.body as { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[] } | null)?.choices?.[0];
  const text = textOrNull(choice?.message?.content);
  if (!text) return { ok: false, code: "bad_response", httpStatus: r.status };
  return { ok: true, text, finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null, endpoint: "chat-completions" };
}

async function openAIResponses(http: AiHttpDeps, input: ContentJsonInput): Promise<ContentJsonResult> {
  const r = await send(http, AI_ENDPOINTS.openaiResponses, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${input.apiKey.reveal()}` },
    body: JSON.stringify({
      model: input.model,
      instructions: input.system,
      input: input.user,
      text: { format: { type: "json_object" } },
      ...(input.maxTokens ? { max_output_tokens: Math.max(input.maxTokens, 4000) } : {}),
    }),
  });
  if (!r.ok) return { ok: false, code: r.code, httpStatus: null };
  if (r.status < 200 || r.status >= 300) return httpError(r.status);
  const data = r.body as { output_text?: unknown; status?: unknown; output?: { content?: { type?: string; text?: string }[] }[] } | null;
  const text =
    textOrNull(data?.output_text) ??
    textOrNull(data?.output?.flatMap((item) => item.content ?? []).filter((p) => p.type === "output_text").map((p) => p.text ?? "").join(""));
  if (!text) return { ok: false, code: "bad_response", httpStatus: r.status };
  return { ok: true, text, finishReason: data?.status === "incomplete" ? "length" : "stop", endpoint: "responses" };
}

/** 키트 원본 extractJson과 같다(```json 울타리 제거 후 JSON.parse). 실패하면 null. */
export function parseContentJson(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
