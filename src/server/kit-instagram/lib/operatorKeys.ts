import "server-only";
import { isMemberFirstKey, readKeyForOwner, type MemberApiKeyProvider } from "@/server/member-channels/service";
import type { ApiKeyProvider as SiteKeyProvider } from "@/server/distribution/api-keys/core";

// 인스타 키트 v1.11 이식: 키트 user_api_keys(회원별 평문 키) 대신 사이트 키 저장소(readOperatorApiKey, 암호화 저장).
// 키 등록·삭제는 사이트 연결 관리 화면에서만 한다(키트 설정 화면의 입력 칸은 그 화면 링크로 바꿈).
// 사이트는 관리자 전용이라 "본인 키만" 규칙은 "관리자가 등록한 운영 키"로 바뀐다(관리자 확인을 마친 흐름에서만 부름).

export const KIT_TO_SITE_KEY = {
  openai: "openai_api_key",
  anthropic: "anthropic_api_key",
  gemini: "gemini_api_key",
  perplexity: "perplexity_api_key",
  facebook_app_id: "facebook_app_id",
  facebook_app_secret: "facebook_app_secret",
  unified_config_id: "instagram_unified_config_id",
  cronjob_org_api_key: "cronjob_org_api_key",
  apify: "apify_api_key",
  pixabay: "pixabay_api_key",
  pexels: "pexels_api_key",
} as const satisfies Record<string, SiteKeyProvider>;

export type KitKeyProvider = keyof typeof KIT_TO_SITE_KEY;
export const KIT_KEY_PROVIDERS = Object.keys(KIT_TO_SITE_KEY) as KitKeyProvider[];

export const KEY_SETTINGS_HREF = "/admin/distribution/connections#cn-keys"; // API 키 칸(연결 관리 page.tsx id="cn-keys")
export const KEY_SETTINGS_MESSAGE = "API 키는 관리자 연결 관리 화면(/admin/distribution/connections)에서 등록하고 지웁니다.";

export function isKitKeyProvider(v: unknown): v is KitKeyProvider {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(KIT_TO_SITE_KEY, v);
}

/** 화면에서 내 계정에 저장·삭제하는 키면 사이트 이름, 아니면(Meta 앱 자격 키·cron-job.org) null(12-12). */
export function memberKeyFor(provider: unknown): MemberApiKeyProvider | null {
  if (!isKitKeyProvider(provider)) return null;
  const site = KIT_TO_SITE_KEY[provider];
  return isMemberFirstKey(site) ? site : null;
}

/** 키트 이름으로 키 하나: ownerId가 있으면 내 계정 키 → 없으면 운영 키(12-12). 없거나 형식이 틀리면 null. 값을 로그·응답·화면에 싣지 말 것. */
export async function readKitKey(provider: KitKeyProvider, ownerId?: string | null): Promise<string | null> {
  return readKeyForOwner(ownerId, KIT_TO_SITE_KEY[provider]);
}

/** 등록된 키트 키 이름 모음(값은 돌려주지 않음). */
export async function registeredKitKeys(providers: readonly KitKeyProvider[] = KIT_KEY_PROVIDERS, ownerId?: string | null): Promise<Set<KitKeyProvider>> {
  const got = await Promise.all(providers.map(async (p) => [p, (await readKitKey(p, ownerId)) !== null] as const));
  return new Set(got.filter(([, ok]) => ok).map(([p]) => p));
}
