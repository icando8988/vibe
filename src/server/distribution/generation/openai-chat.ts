/**
 * 공급자 1회 호출(의존성 주입). DRAFT-GEN-001 → 2026-12-04 AI 3사 공용화.
 * - 이름은 기존대로 두고, 실제 호출은 공용 src/server/ai/content-json.ts(OpenAI·Anthropic·Gemini)에 맡긴다.
 * - fetch는 주입받는다. 이 모듈은 기본 fetch를 쓰지 않는다 → 실제(유료) 호출 경로는 runtime 배선에서만 등록된다.
 * - 키는 공급자 머리글로만 보낸다(URL·본문·결과·오류에 남기지 않음). 재시도하지 않는다(OpenAI Responses 전환 한 번 제외).
 * - timeout·응답 유실도 과금됐을 수 있으므로 자동 재요청하지 않는다.
 * - 끝맺음 이유는 "stop" / "length" / 그 밖(원문)으로 맞춘다(Anthropic max_tokens·Gemini MAX_TOKENS → length).
 */
import { AI_ENDPOINTS, generateContentJson, type AiHttpDeps } from "@/server/ai/content-json";
import type { ContentProvider } from "@/kits/shared/ai/content-models";
import type { SecretToken } from "../connections/crypto";
import type { ChatMessage } from "./prompts";
import type { ProviderErrorCode } from "./types";

export const OPENAI_CHAT_URL = AI_ENDPOINTS.openaiChat;

export type GenerationHttpDeps = AiHttpDeps;

export type ChatResult =
  | { ok: true; content: string; finishReason: string | null }
  | { ok: false; code: ProviderErrorCode; httpStatus: number | null };

const LENGTH = new Set(["length", "max_tokens", "MAX_TOKENS"]);
const STOP = new Set(["stop", "end_turn", "stop_sequence", "STOP"]);

export function normalizeFinishReason(v: string | null): string | null {
  if (v === null) return null;
  if (LENGTH.has(v)) return "length";
  if (STOP.has(v)) return "stop";
  return v;
}

export async function requestChatJson(
  http: GenerationHttpDeps,
  input: { provider?: ContentProvider; apiKey: SecretToken; model: string; messages: ChatMessage[]; maxTokens: number },
): Promise<ChatResult> {
  const system = input.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const user = input.messages.filter((m) => m.role === "user").map((m) => m.content).join("\n\n");
  const r = await generateContentJson(http, {
    provider: input.provider ?? "openai",
    apiKey: input.apiKey,
    model: input.model,
    system,
    user,
    maxTokens: input.maxTokens,
    temperature: 0.7,
  });
  // 글자 없이 한도에서 끊긴 답은 잘린 답과 같게(출력 검사가 finish_length "응답이 길이 제한으로 잘림"으로 알린다)
  if (!r.ok) {
    if (r.code === "truncated") return { ok: true, content: "", finishReason: "length" };
    return { ok: false, code: r.code === "bad_model" ? "rejected" : r.code, httpStatus: r.httpStatus };
  }
  return { ok: true, content: r.text, finishReason: normalizeFinishReason(r.finishReason) };
}
