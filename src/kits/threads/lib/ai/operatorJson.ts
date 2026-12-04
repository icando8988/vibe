import "server-only";
import { SecretToken } from "@/server/distribution/connections/crypto";
import { loadAiPreferencesFor } from "@/server/ai/preferences";
import { generateContentJson, parseContentJson } from "@/server/ai/content-json";
import { readOperatorApiKey } from "@/server/distribution/api-keys/service";
import { CONTENT_PROVIDER_KEY } from "@/kits/shared/ai/content-models";

export async function generateOperatorJson(actorId: string, system: string, user: string, maxTokens = 4000): Promise<Record<string, unknown>> {
  const prefs = await loadAiPreferencesFor(actorId);
  const provider = prefs.provider;
  const key = await readOperatorApiKey(CONTENT_PROVIDER_KEY[provider]);
  if (!key) throw new Error(`${provider} API 키가 관리자 API 키 저장소에 등록되지 않았습니다.`);
  const result = await generateContentJson({ fetch: (url, init) => fetch(url, init), timeoutMs: 60_000 }, {
    provider, apiKey: new SecretToken(key), model: prefs.models[provider], system, user, maxTokens,
  });
  if (!result.ok) throw new Error(`AI 생성 요청에 실패했습니다 (${result.code}).`);
  const parsed = parseContentJson(result.text);
  if (!parsed) throw new Error("AI 응답 JSON을 해석하지 못했습니다.");
  return parsed;
}
