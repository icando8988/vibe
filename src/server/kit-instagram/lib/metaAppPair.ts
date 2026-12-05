// Meta 앱 키 "같은 칸 쌍" 판정(2026-12-05, Claude-IT12master msg_abe1938ad543). server-only 아님 — 설정 화면·시험도 같은 함수로 단추 조건을 맞춘다.
// Facebook 로그인·통합 로그인은 앱 ID와 시크릿을 반드시 같은 칸 묶음에서 쓴다(인증 요청의 client_id와 코드 교환의 client_id·secret이 같은 앱이어야 함).
// 예전: facebook_app_id가 있으면 시크릿이 없어도 그 칸을 골라 콜백에서 실패했다 → 이제 ID·시크릿 둘 다 있는 쌍만 고른다.

export type MetaAppKeyName = "facebook_app_id" | "facebook_app_secret" | "meta_app_id" | "meta_app_secret";
export type MetaAppPairSource = "facebook" | "meta";

/** ID·시크릿 둘 다 있는 쌍. Facebook 앱 쌍 우선, 없으면 Instagram(meta) 앱 쌍, 둘 다 없으면 null. */
export function metaAppPairSource(has: (p: MetaAppKeyName) => boolean): MetaAppPairSource | null {
  if (has("facebook_app_id") && has("facebook_app_secret")) return "facebook";
  if (has("meta_app_id") && has("meta_app_secret")) return "meta";
  return null;
}

export const META_APP_PAIR_KEYS: Readonly<Record<MetaAppPairSource, { id: MetaAppKeyName; secret: MetaAppKeyName }>> = Object.freeze({
  facebook: { id: "facebook_app_id", secret: "facebook_app_secret" },
  meta: { id: "meta_app_id", secret: "meta_app_secret" },
});

export const META_APP_PAIR_MISSING =
  "Meta 앱 ID와 시크릿 코드를 같은 칸 묶음으로(Facebook 앱 ID·시크릿 또는 Instagram 앱 ID·시크릿) 함께 등록해 주세요.";
