import "server-only";
import { SecretToken } from "@/server/distribution/connections/crypto";
import { loadAiPreferencesFor } from "@/server/ai/preferences";
import { describeAiFailure, generateContentJson, parseContentJson } from "@/server/ai/content-json";
import { readKeyForOwner } from "@/server/member-channels/service";
import { CONTENT_PROVIDER_KEY } from "@/kits/shared/ai/content-models";

export async function generateOperatorJson(actorId: string, system: string, user: string, maxTokens = 4000): Promise<Record<string, unknown>> {
  const prefs = await loadAiPreferencesFor(actorId);
  const provider = prefs.provider;
  const key = await readKeyForOwner(actorId, CONTENT_PROVIDER_KEY[provider]);
  if (!key) throw new Error(`${provider} API 키가 내 계정이나 관리자 API 키 저장소에 등록되지 않았습니다.`);
  const result = await generateContentJson({ fetch: (url, init) => fetch(url, init), timeoutMs: 60_000 }, {
    provider, apiKey: new SecretToken(key), model: prefs.models[provider], system, user, maxTokens,
  });
  if (!result.ok && result.code === "truncated") throw new Error("AI 답이 길이 한도에서 끊겼습니다(생각이 길어짐). 다시 시도하거나 다른 모델을 골라 주세요.");
  if (!result.ok) throw new Error(`AI 생성 요청에 실패했습니다 (${describeAiFailure(result)}).`);
  if (result.finishReason === "MAX_TOKENS" || result.finishReason === "length" || result.finishReason === "max_tokens") {
    throw new Error("AI 답이 길이 한도에서 잘렸습니다. 다시 시도하거나 다른 모델을 골라 주세요.");
  }
  const parsed = parseContentJson(result.text);
  if (!parsed) throw new Error("AI 응답 JSON을 해석하지 못했습니다.");
  return parsed;
}
