import "server-only";
// 키는 사이트 운영자 키 저장소(암호화)에서 읽는다(키트 원본 user_api_keys 평문 표 대신).
import { listApiKeyStatus, readOperatorApiKey, type ApiKeyProvider } from "@/server/distribution/api-keys/service";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminDb = { from: (table: string) => any };

/** 키트 provider 이름 → 사이트 공용 provider 이름. */
export const PROVIDER_MAP = {
  anthropic: "anthropic_api_key",
  gemini: "gemini_api_key",
  perplexity: "perplexity_api_key",
  youtube_api_key: "youtube_api_key",
} as const satisfies Record<string, ApiKeyProvider>;
export type MemberKeyProvider = keyof typeof PROVIDER_MAP;

export function isMemberKeyProvider(v: string): v is MemberKeyProvider {
  return Object.prototype.hasOwnProperty.call(PROVIDER_MAP, v);
}

export async function getMemberKey(_admin: AdminDb, _userId: string, provider: string): Promise<string | null> {
  if (!isMemberKeyProvider(provider)) return null;
  const v = (await readOperatorApiKey(PROVIDER_MAP[provider]))?.trim() ?? "";
  return v || null;
}

/** 등록 여부(등록 키 또는 서버 환경값이 있으면 등록됨). 값은 읽지 않는다. */
export async function getRegisteredMemberKeys(): Promise<Set<MemberKeyProvider>> {
  const result = await listApiKeyStatus();
  if (result.status !== "ok") return new Set();
  const configured = new Set<string>(result.keys.filter((k) => k.state !== "missing").map((k) => k.provider));
  return new Set((Object.keys(PROVIDER_MAP) as MemberKeyProvider[]).filter((p) => configured.has(PROVIDER_MAP[p])));
}
