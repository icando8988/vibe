/**
 * API 등록 화면 키 카드 판정(순수, 시험 대상). Backend 계약 BE-API-KEY-REGISTRY-CONTRACT 3절, Design 사양 4-2.
 * 키 원문·가린 값·길이는 서버가 주지 않고 화면도 다루지 않는다. 상태·쓰는 곳·시각만 쓴다.
 */
import type { ApiKeyProvider, ApiKeyStatusDto, ApiKeyWriteNotice } from "@/server/distribution/api-keys/core";
import type { Fact } from "../dashboard-model";
import type { AiPrefNotice } from "@/server/ai/preferences-core";
import { CONTENT_PROVIDER_KEY, contentModelLabel, type ContentModelOption, type ContentProvider } from "@/kits/shared/ai/content-models";

/** 카드 상태 글(Design 사양 1-1): 등록됨 ●, 서버 설정값 ●, 미등록 ○ */
export function keyStateFact(state: ApiKeyStatusDto["state"]): Fact {
  if (state === "registered") return { tone: "value", text: "등록됨" };
  if (state === "server_env") return { tone: "value", text: "서버 설정값 사용 중" };
  return { tone: "waiting", text: "미등록" };
}

/** 카드 조각 주소(자동화 화면의 "등록하기" 링크가 바로 이 카드로 오게). */
export function keyAnchor(provider: ApiKeyProvider): string {
  return `key-${provider.replace(/_/g, "-")}`;
}

/** 삭제 확인 문장. 화면에서 등록한 값만 지우고, 서버 설정값이 있으면 그 값으로 돌아간다(계약 3절). */
export function deleteWarning(key: Pick<ApiKeyStatusDto, "usedBy">): string {
  const uses = key.usedBy.length ? key.usedBy.join(", ") : "이 키를 쓰는 기능";
  return `이 키를 지우면 되돌릴 수 없습니다. 서버 설정값이 없으면 ${uses}을(를) 쓸 수 없게 됩니다.`;
}

export type KeyNotice = { tone: "info" | "warning" | "error"; title: string; text: string };

/** 저장·삭제 결과 안내. 주소의 notice는 허용 목록 코드만 받는다(임의 문자열 렌더 없음). */
export const KEY_NOTICE: Readonly<Record<ApiKeyWriteNotice, KeyNotice>> = Object.freeze({
  key_saved: { tone: "info", title: "키를 저장했습니다", text: "저장한 키는 다시 보이지 않습니다. 바꾸려면 새 키를 넣어 교체하세요." },
  key_deleted: { tone: "info", title: "키를 지웠습니다", text: "서버 설정값이 있으면 그 값을 씁니다." },
  key_invalid: { tone: "error", title: "키 형식이 맞지 않습니다", text: "저장하지 않았습니다. 키를 다시 확인해 넣어 주세요." },
  key_storage_not_ready: { tone: "warning", title: "키 저장 준비 전", text: "서버의 암호화 설정이 준비되지 않아 저장하지 않았습니다." },
  key_denied: { tone: "error", title: "권한이 없습니다", text: "승인된 관리자만 키를 등록하거나 지울 수 있습니다. 로그인 상태를 확인하세요." },
  key_failed: { tone: "error", title: "처리하지 못했습니다", text: "서버가 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도하세요." },
});

/** 글 생성 AI 선택 저장 결과 안내(허용 목록 코드만). */
export const PREF_NOTICE: Readonly<Record<AiPrefNotice, KeyNotice>> = Object.freeze({
  pref_saved: { tone: "info", title: "AI 선택을 저장했습니다", text: "다음 글 생성부터 고른 공급자·모델을 씁니다." },
  pref_invalid: { tone: "error", title: "고를 수 없는 값입니다", text: "저장하지 않았습니다. 목록에서 다시 골라 주세요." },
  pref_storage_not_ready: { tone: "warning", title: "저장 준비 전", text: "서버 저장 연결이 준비되지 않아 저장하지 않았습니다." },
  pref_denied: { tone: "error", title: "권한이 없습니다", text: "승인된 관리자만 바꿀 수 있습니다. 로그인 상태를 확인하세요." },
  pref_failed: { tone: "error", title: "처리하지 못했습니다", text: "서버가 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도하세요." },
});

export function keyNotice(raw: unknown): KeyNotice | null {
  if (typeof raw !== "string") return null;
  if (Object.prototype.hasOwnProperty.call(KEY_NOTICE, raw)) return KEY_NOTICE[raw as ApiKeyWriteNotice];
  if (Object.prototype.hasOwnProperty.call(PREF_NOTICE, raw)) return PREF_NOTICE[raw as AiPrefNotice];
  return null;
}

/** 글 생성 AI 키 카드 → 공급자(그 밖의 키는 null). */
export function contentProviderOfKey(provider: ApiKeyProvider): ContentProvider | null {
  return (Object.keys(CONTENT_PROVIDER_KEY) as ContentProvider[]).find((p) => CONTENT_PROVIDER_KEY[p] === provider) ?? null;
}

/** 공급사 공식 키 발급 주소(외부 안내 서버 대신). */
export const KEY_ISSUE_URL: Readonly<Partial<Record<ApiKeyProvider, string>>> = Object.freeze({
  openai_api_key: "https://platform.openai.com/api-keys",
  anthropic_api_key: "https://console.anthropic.com/settings/keys",
  gemini_api_key: "https://aistudio.google.com/apikey",
  strava_client_id: "https://www.strava.com/settings/api",
  strava_client_secret: "https://www.strava.com/settings/api",
});

/** 모델 선택 목록 한 줄: "이름 · 용도", Preview는 끝에 (미리보기). 최신순(공용 목록 순서 그대로). */
export function modelOptionText(m: ContentModelOption): string {
  return m.lifecycle === "preview" ? contentModelLabel(m) + " (미리보기)" : contentModelLabel(m);
}

/** 키 줄 묶음(쓰레드 설정 화면처럼 한 열 섹션, 섹션 안 키마다 한 줄). 모든 키가 정확히 한 섹션에 들어간다(시험). */
export type KeySection = { id: string; title: string; note: string; providers: readonly ApiKeyProvider[] };
export const KEY_SECTIONS: readonly KeySection[] = Object.freeze([
  {
    id: "cn-keys-platform",
    title: "플랫폼 앱 키",
    note: "계정 연결에 쓰는 Meta 앱 값입니다. 시크릿 코드는 저장한 뒤 전부 가립니다.",
    // instagram_unified_config_id: 인스타 통합 로그인 구성 ID(주인님 12-05 결정). 비밀값 아님 — SECRET_KEY_PROVIDERS에 넣지 않고 공통 미리보기 규칙 그대로.
    // Instagram 앱 ID·시크릿 칸은 뺐다(주인님 12-06 "인스타그램 방식 연동은 사용안하니 삭제"). 키 종류는 Backend가 서버에서 지운다(BE-DIST-INSTA-REMOVE).
    providers: ["threads_app_id", "threads_app_secret", "facebook_app_id", "facebook_app_secret", "instagram_unified_config_id"],
  },
  {
    id: "cn-keys-ai",
    title: "AI 키",
    note: "글 생성과 세 자동화 키트가 함께 쓰는 키입니다.",
    providers: ["openai_api_key", "gemini_api_key", "perplexity_api_key", "anthropic_api_key"],
  },
  {
    id: "cn-keys-collect",
    title: "수집·사진 키",
    note: "주제 수집과 글에 붙일 무료 사진에 쓰는 키입니다.",
    providers: ["apify_api_key", "youtube_api_key", "pixabay_api_key"],
  },
  {
    id: "cn-keys-schedule",
    title: "예약",
    note: "예약 게시를 정해진 시각에 부르는 cron-job.org 키입니다.",
    providers: ["cronjob_org_api_key"],
  },
  {
    id: "cn-keys-strava",
    title: "Strava",
    note: "관리자 훈련 화면에서만 쓰는 Strava 앱 값입니다. Strava 개발자 화면(settings/api)에서 앱을 만든 뒤 넣어 주세요. 앱의 Authorization Callback Domain에는 이 사이트의 도메인을 적습니다.",
    providers: ["strava_client_id", "strava_client_secret"],
  },
]);

/** 시크릿류는 앞부분도 보이지 않게 늘 전부 가린다(복호화도 하지 않음). */
/** 화면에 그리지 않는 키(주인님 12-05 "Pexels 사용 안해 삭제해줘", 모든 화면). 키 종류·저장값은 그대로 두고 화면에서만 뺀다. */
export const HIDDEN_KEY_PROVIDERS: readonly ApiKeyProvider[] = Object.freeze(["pexels_api_key"]);

export const SECRET_KEY_PROVIDERS: ReadonlySet<ApiKeyProvider> = new Set<ApiKeyProvider>(["threads_app_secret", "facebook_app_secret", "strava_client_secret"]);

export const FULL_MASK = "••••••••";

/** 가린 값: 12자 이상이면 앞 4자만 보이고 나머지는 점(길이는 알리지 않음). 쓰레드 설정 화면과 같은 규칙. */
export function maskKeyValue(value: string): string {
  return `${value.length >= 12 ? value.slice(0, 4) : ""}${FULL_MASK}`;
}
