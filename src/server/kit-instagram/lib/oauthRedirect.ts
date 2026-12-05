import { KIT_API_BASE, SITE_URL } from "./deployment";
// 인스타 키트 v1.11 이식: 원본은 AIMaster 새 주소(auto-instagram-posting.buylife.xyz)와 옛 *.vercel.app 주소(환경변수)를 함께 지원했다.
// 사이트에는 옛 주소가 없으므로 사이트 주소(NEXT_PUBLIC_SITE_URL) 하나만 쓴다. old/new 갈래와 함수 이름은 부르는 쪽을 위해 남긴다(둘 다 같은 값).
export const SITE_ORIGIN = SITE_URL;

/** Meta 앱 설정 › 기본 설정 › 앱 도메인 — 아래 리디렉션 주소와 같은 사이트 주소의 호스트(화면 안내와 실제 OAuth가 같은 값을 쓰게, 2026-12-05). */
export const META_APP_DOMAIN = hostOfUrl(SITE_ORIGIN);

/** 주소 글에서 호스트만 뽑는다. 비었거나 형식이 틀리면(예: https:// 빠짐) 빈 값 — 이 파일을 부르는 콜백·예약 게시가 불러오는 순간 멈추지 않게(2026-12-05). */
export function hostOfUrl(value: string): string {
  if (!value) return "";
  try {
    return new URL(value).host;
  } catch {
    return "";
  }
}

export type CallbackMode = "old" | "new";

// Facebook 로그인 방식
export const FACEBOOK_REDIRECT_NEW = `${SITE_ORIGIN}${KIT_API_BASE}/instagram/callback`;
export function FACEBOOK_REDIRECT_OLD(): string {
  return FACEBOOK_REDIRECT_NEW;
}
export function FACEBOOK_REDIRECT_FOR(_mode: CallbackMode): string {
  return FACEBOOK_REDIRECT_NEW;
}

// 통합 로그인 방식(Meta "API setup with Unified login", 2026-12-05) — Meta 앱 › 통합 로그인 구성의 리디렉션 URL에 이 값을 그대로 등록한다(화면 안내와 실제 OAuth가 같은 상수).
export const UNIFIED_REDIRECT_NEW = `${SITE_ORIGIN}${KIT_API_BASE}/instagram/callback/unified`;
export function UNIFIED_REDIRECT_FOR(_mode: CallbackMode): string {
  return UNIFIED_REDIRECT_NEW;
}

// Instagram 로그인 방식(BYOK)
export const INSTAGRAM_REDIRECT_NEW = `${SITE_ORIGIN}${KIT_API_BASE}/instagram/callback/byok`;
export function INSTAGRAM_REDIRECT_OLD(): string {
  return INSTAGRAM_REDIRECT_NEW;
}
export function INSTAGRAM_REDIRECT_FOR(_mode: CallbackMode): string {
  return INSTAGRAM_REDIRECT_NEW;
}
