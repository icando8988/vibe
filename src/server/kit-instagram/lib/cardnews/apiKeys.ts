import "server-only";
import { KIT_TO_SITE_KEY, readKitKey, registeredKitKeys } from "@/server/kit-instagram/lib/operatorKeys";
import { listMemberApiKeys } from "@/server/member-channels/service";

export type ApiKeyProvider = "openai" | "gemini" | "anthropic";
/** 배경 무료 사진 검색(v1.63) — 공용 user_api_keys 항목, 감성 글귀 등에서 넣은 키 그대로 재사용 */
export type PhotoKeyProvider = "pixabay" | "pexels";
/** 설정 화면에서 저장·삭제할 수 있는 키(AI 키 + 공용 연동 키, v1.24) */
export type SettingsKeyProvider = ApiKeyProvider | "cronjob_org_api_key";

export const PROVIDER_LABELS: Record<SettingsKeyProvider, string> = {
  openai: "OpenAI API 키 (선택 - 문구 기획용)",
  gemini: "Google Gemini API 키 (배경 이미지 생성에 필수, 문구 기획에도 사용)",
  anthropic: "Anthropic Claude API 키 (선택 - 문구 기획용)",
  cronjob_org_api_key: "cron-job.org API 키 (선택 - 인스타 예약 게시를 내 cron-job.org로 실행할 때)",
};

export const ALL_PROVIDERS: SettingsKeyProvider[] = [
  "openai",
  "gemini",
  "anthropic",
  "cronjob_org_api_key", // v1.24: 공용 연동 키 — 다른 프로그램에서 넣었으면 그대로 「등록됨」
];

/**
 * 이식: user_api_keys 대신 사이트 키 저장소(관리자가 연결 관리 화면에 등록한 운영 키). 없으면 null → 호출부가 등록 안내.
 */
export async function getUserApiKey(
  userId: string,
  provider: ApiKeyProvider | PhotoKeyProvider
): Promise<string | null> {
  return readKitKey(provider, userId);
}

/**
 * 등록 여부만(이식: 키 값·가린 값은 돌려주지 않는다).
 */
export async function getRegisteredApiKeys(
  userId: string
): Promise<Record<string, { registered: boolean; maskedKey?: string }>> {
  const [got, member] = await Promise.all([registeredKitKeys(ALL_PROVIDERS, userId), listMemberApiKeys()]);
  const mine = new Set<string>(member.ok ? member.keys.filter((k) => k.mine).map((k) => k.provider) : []);
  const result: Record<string, { registered: boolean; maskedKey?: string }> = {};
  for (const p of ALL_PROVIDERS) {
    result[p] = !got.has(p) ? { registered: false } : { registered: true, maskedKey: mine.has(KIT_TO_SITE_KEY[p]) ? "내 키 등록됨" : "공용 키 사용 중" };
  }
  return result;
}

export function maskApiKey(key: string): string {
  if (!key) return "";
  if (key.length <= 8) return "••••••••";
  const prefix = key.slice(0, 6);
  const suffix = key.slice(-4);
  return `${prefix}••••••••••••${suffix}`;
}
