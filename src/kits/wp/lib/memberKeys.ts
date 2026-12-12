import "server-only";
// 키 읽기: 내 계정 키(계정별 암호화 저장소 member_api_keys) → 없으면 사이트 운영자 공용 키 저장소·서버 환경값.
// 키트 원본 user_api_keys(회원별 평문) 자리를 계정별 암호화 저장소로 되살렸다(2026-12-12 주인님 "사용자별로 API키 저장·공유").
import { listApiKeyStatus, type ApiKeyProvider } from "@/server/distribution/api-keys/service";
import { listMemberApiKeys, readMemberApiKey, type MemberApiKeyProvider } from "@/server/member-channels/service";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminDb = { from: (table: string) => any };

/** 키트 provider 이름 → 사이트 공용 provider 이름. google 두 개는 블로거 연결용(회원 본인 구글 OAuth 앱, 원본 키트와 같음). */
export const PROVIDER_MAP = {
  anthropic: "anthropic_api_key",
  gemini: "gemini_api_key",
  perplexity: "perplexity_api_key",
  youtube_api_key: "youtube_api_key",
  google_client_id: "google_client_id",
  google_client_secret: "google_client_secret",
} as const satisfies Record<string, MemberApiKeyProvider>;
export type MemberKeyProvider = keyof typeof PROVIDER_MAP;

/** 저장 형식 검사(운영자 저장소 규칙이 있는 키는 그 규칙, google 둘은 여기서). */
export const GOOGLE_KEY_PATTERNS: Partial<Record<MemberKeyProvider, RegExp>> = {
  google_client_id: /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/,
  google_client_secret: /^[A-Za-z0-9_-]{20,100}$/,
};

export function isMemberKeyProvider(v: string): v is MemberKeyProvider {
  return Object.prototype.hasOwnProperty.call(PROVIDER_MAP, v);
}

/** 서버 내부 전용: 키 값(내 키 → 공용 키). 값을 로그·응답에 싣지 말 것. */
export async function getMemberKey(_admin: AdminDb, userId: string, provider: string): Promise<string | null> {
  if (!isMemberKeyProvider(provider)) return null;
  const v = (await readMemberApiKey(userId, PROVIDER_MAP[provider]))?.trim() ?? "";
  return v || null;
}

/** 등록 여부(내 키, 또는 공용 키·서버 환경값). 값은 읽지 않는다. mine = 내 계정에 저장한 키. */
export async function getRegisteredMemberKeys(): Promise<Set<MemberKeyProvider>> {
  return (await getMemberKeyStates()).registered;
}

export async function getMemberKeyStates(): Promise<{ registered: Set<MemberKeyProvider>; mine: Set<MemberKeyProvider> }> {
  const [shared, own] = await Promise.all([listApiKeyStatus(), listMemberApiKeys()]);
  const configured = new Set<string>(shared.status === "ok" ? shared.keys.filter((k) => k.state !== "missing").map((k) => k.provider) : []);
  const mineSet = new Set<string>(own.ok ? own.keys.filter((k) => k.mine).map((k) => k.provider) : []);
  const all = Object.keys(PROVIDER_MAP) as MemberKeyProvider[];
  const mine = new Set(all.filter((p) => mineSet.has(PROVIDER_MAP[p])));
  const registered = new Set(all.filter((p) => mine.has(p) || configured.has(PROVIDER_MAP[p] as ApiKeyProvider)));
  return { registered, mine };
}
