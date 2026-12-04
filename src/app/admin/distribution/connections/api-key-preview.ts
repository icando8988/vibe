import "server-only";
/**
 * 키 줄의 가린 값(서버 전용). 원문은 이 함수 안에서만 쓰고 돌려주는 값은 가린 글자뿐이다.
 * - 관리자 확인: 부르는 쪽이 먼저 listApiKeyStatus(관리자 확인 포함)로 status ok를 받은 뒤에만 부른다.
 * - 시크릿류는 복호화하지 않고 늘 전부 가린다. 서버 설정값(환경값)과 같은 값도 전부 가린다.
 * - 화면에서 등록한 키가 시크릿뿐이면 키 저장소를 아예 읽지 않는다.
 */
import { API_KEY_SPECS, type ApiKeyListResult, type ApiKeyProvider } from "@/server/distribution/api-keys/core";
import { serverEffectiveEnv } from "@/server/distribution/api-keys/service";
import { FULL_MASK, SECRET_KEY_PROVIDERS, maskKeyValue } from "./api-key-model";

export async function keyPreviews(result: ApiKeyListResult): Promise<Partial<Record<ApiKeyProvider, string>>> {
  if (result.status !== "ok") return {};
  const shown = (provider: ApiKeyProvider) => !SECRET_KEY_PROVIDERS.has(provider);
  const needValues = result.storage === "ready" && result.keys.some((k) => k.state === "registered" && shown(k.provider));
  const values: Readonly<Record<string, string | undefined>> = needValues ? await serverEffectiveEnv() : {};
  const out: Partial<Record<ApiKeyProvider, string>> = {};
  for (const { provider, state } of result.keys) {
    if (state === "missing") continue;
    const envName = API_KEY_SPECS[provider].envName;
    const value = state === "registered" && shown(provider) ? values[envName]?.trim() : undefined;
    out[provider] = value && value !== process.env[envName]?.trim() ? maskKeyValue(value) : FULL_MASK;
  }
  return out;
}
