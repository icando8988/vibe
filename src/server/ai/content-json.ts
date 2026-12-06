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

/** truncated: 답 길이 한도(maxOutputTokens)에서 끊겨 글자가 하나도 없음(생각 단계에서 한도를 다 씀). */
export type AiErrorCode = "timeout" | "network" | "rate_limited" | "auth" | "rejected" | "http_5xx" | "bad_response" | "bad_model" | "truncated";

/**
 * Gemini 답 길이 한도 최소값. 공식 문서(aistudio.google.com/docs/thinking "Token limits and max_output_tokens", 2026-12-05 확인):
 * 한도는 "생각 토큰을 포함한" 최대치이고 낮으면 답이 잘리거나 비어 온다. docs/long-decode는 32K보다 낮은 기존 앱은 32,768로 올리라고 권한다.
 * Gemini 4는 기본으로 생각하고(hydrogen·neon high) 3.8 Flash도 생각한다(medium). 한도는 상한일 뿐이라 올려도 답이 길어지지 않는다
 * (OpenAI 추론형 최소 4,000과 같은 방식, 길이는 각 호출의 출력 검사가 다시 막는다).
 */
export const GEMINI_MIN_OUTPUT_TOKENS = 32_768;

export type ContentJsonResult =
  | { ok: true; text: string; finishReason: string | null; endpoint: "chat-completions" | "responses" | "messages" | "generate-content" }
  | { ok: false; code: AiErrorCode; httpStatus: number | null; detail?: string };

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

/** 거절 이유 한 줄 최대 길이 */
export const REJECT_DETAIL_MAX = 200;

/**
 * 공급사 거절 응답에서 사람이 읽을 이유만 꺼내 비밀값 모양을 가린다(2026-12-06 운영 rejected 원인 확인용).
 * 실제 키 문자열·sk-/pplx-/AIza·Bearer 값·32자 넘는 토큰 모양은 모두 가린 뒤 REJECT_DETAIL_MAX 글자로 자른다.
 */
export function redactRejectDetail(raw: string, apiKey?: SecretToken): string {
  let text = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } | unknown; message?: unknown } | null;
    const err = parsed && typeof parsed === "object" ? (parsed as { error?: unknown }).error : undefined;
    const msg = err && typeof err === "object" ? (err as { message?: unknown }).message : (parsed as { message?: unknown } | null)?.message;
    if (typeof msg === "string") text = msg;
    else if (typeof err === "string") text = err;
  } catch {
    // JSON이 아니면 원문 그대로 가린다
  }
  const key = apiKey?.reveal();
  if (key && key.length >= 8) text = text.split(key).join("***");
  text = text
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(/\b(sk|pplx|rk|pk)-[A-Za-z0-9_-]{4,}/g, "$1-***")
    .replace(/AIza[0-9A-Za-z_-]{8,}/g, "AIza***")
    .replace(/[A-Za-z0-9_-]{32,}/g, "***")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > REJECT_DETAIL_MAX ? `${text.slice(0, REJECT_DETAIL_MAX)}…` : text;
}

/** 인증·한도·서버 오류는 원문을 싣지 않는다. 그 밖의 4xx(rejected)만 가린 거절 이유를 덧붙인다. */
function httpError(status: number, body?: string, apiKey?: SecretToken): ContentJsonResult {
  if (status === 401 || status === 403) return { ok: false, code: "auth", httpStatus: status };
  if (status === 429) return { ok: false, code: "rate_limited", httpStatus: status };
  if (status >= 500) return { ok: false, code: "http_5xx", httpStatus: status };
  const detail = body ? redactRejectDetail(body, apiKey) : "";
  return detail ? { ok: false, code: "rejected", httpStatus: status, detail } : { ok: false, code: "rejected", httpStatus: status };
}

/** 화면 오류 문구에 덧붙일 「(rejected 400: 이유)」 꼴. 이유가 없으면 「(rejected 400)」. */
export function describeAiFailure(result: { code: AiErrorCode; httpStatus: number | null; detail?: string }): string {
  const status = result.httpStatus ? ` ${result.httpStatus}` : "";
  const detail = result.detail ? `: ${result.detail}` : "";
  return `${result.code}${status}${detail}`;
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
    if (r.status < 200 || r.status >= 300) return httpError(r.status, r.text, apiKey);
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
        generationConfig: { responseMimeType: "application/json", ...(input.maxTokens ? { maxOutputTokens: Math.max(input.maxTokens, GEMINI_MIN_OUTPUT_TOKENS) } : {}) },
      }),
    });
    if (!r.ok) return { ok: false, code: r.code, httpStatus: null };
    if (r.status < 200 || r.status >= 300) return httpError(r.status, r.text, apiKey);
    const data = r.body as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: unknown }[] } | null;
    const c = data?.candidates?.[0];
    const text = textOrNull(c?.content?.parts?.map((p) => p.text ?? "").join(""));
    // 생각만 하다 한도에 걸리면 글자 없이 MAX_TOKENS로 끝난다 — 형식 오류가 아니라 잘림으로 알린다
    if (!text) return { ok: false, code: c?.finishReason === "MAX_TOKENS" ? "truncated" : "bad_response", httpStatus: r.status };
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
      const retried = await openAIResponses(http, input);
      // 넘어간 뒤에도 거절이면 첫 Chat 거절 이유를 앞에 붙인다(2026-12-06 제안 '나' — 운영에서 Chat 이유가 안 보였다).
      // 인증·한도·서버 오류는 원문을 싣지 않는 규칙 그대로라 rejected일 때만.
      if (!retried.ok && retried.code === "rejected") {
        const chat = redactRejectDetail(r.text, apiKey);
        if (chat) return { ...retried, detail: `Chat ${r.status}: ${chat} / Responses: ${retried.detail ?? "이유 없음"}` };
      }
      return retried;
    }
    return httpError(r.status, r.text, apiKey);
  }
  const choice = (r.body as { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[] } | null)?.choices?.[0];
  const text = textOrNull(choice?.message?.content);
  if (!text) return { ok: false, code: "bad_response", httpStatus: r.status };
  return { ok: true, text, finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null, endpoint: "chat-completions" };
}

/** Responses json_object가 요구하는 낱말을 채울 한 줄(2026-12-06 운영 rejected 400 원인) */
export const RESPONSES_JSON_HINT = "JSON 형식으로 답하세요.";

/**
 * OpenAI Responses의 text.format json_object는 instructions가 아니라 input 쪽에 "json" 낱말이 있어야 받는다
 * (운영 원문: "Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'.").
 * 이미 있으면(대소문자 무관) 그대로, 없으면 끝에 RESPONSES_JSON_HINT 한 줄을 붙인다.
 */
export function ensureJsonWord(text: string): string {
  return /json/i.test(text) ? text : `${text}\n\n${RESPONSES_JSON_HINT}`;
}

async function openAIResponses(http: AiHttpDeps, input: ContentJsonInput): Promise<ContentJsonResult> {
  const r = await send(http, AI_ENDPOINTS.openaiResponses, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${input.apiKey.reveal()}` },
    body: JSON.stringify({
      model: input.model,
      instructions: input.system,
      input: ensureJsonWord(input.user),
      text: { format: { type: "json_object" } },
      ...(input.maxTokens ? { max_output_tokens: Math.max(input.maxTokens, 4000) } : {}),
    }),
  });
  if (!r.ok) return { ok: false, code: r.code, httpStatus: null };
  if (r.status < 200 || r.status >= 300) return httpError(r.status, r.text, input.apiKey);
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
