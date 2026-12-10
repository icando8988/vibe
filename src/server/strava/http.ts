/**
 * Strava 경로 응답 조립(순수, 시험 대상). 결과 이동은 고정 내부 경로 + 허용 목록 결과 코드만.
 * code·state·token·Strava 메시지를 URL에 싣지 않는다. 모든 응답 no-store, Referrer-Policy no-referrer.
 */
import { clearStateCookieHeader, stateCookieHeader, STRAVA_STATE_COOKIE } from "./crypto";
import { STRAVA_ADMIN_PAGE, STRAVA_AUTHORIZE_URL } from "./core";

export const STRAVA_RESULTS = [
  "connected", "limited_scope", "cancelled", "invalid_state", "denied", "not_ready", "keys_missing", "connected_other",
  "scope_missing", "exchange_failed", "conflict", "disconnected", "disconnect_invalid", "synced", "skipped_recent",
  "rate_limited", "not_connected", "needs_reauth", "failed", "invalid_request", "unexpected",
] as const;
export type StravaResultCode = (typeof STRAVA_RESULTS)[number];

function base(): Headers {
  const h = new Headers();
  h.set("Cache-Control", "no-store");
  h.set("Referrer-Policy", "no-referrer");
  return h;
}

export function stravaResultResponse(result: string, opts: { clearCookie?: boolean } = {}): Response {
  const code: StravaResultCode = (STRAVA_RESULTS as readonly string[]).includes(result) ? (result as StravaResultCode) : "unexpected";
  const h = base();
  h.set("Location", `${STRAVA_ADMIN_PAGE}?strava=${code}`);
  if (opts.clearCookie) h.append("Set-Cookie", clearStateCookieHeader());
  return new Response(null, { status: 303, headers: h });
}

/** Strava 허락 화면으로 이동 + state 쿠키. 대상은 고정 인증 URL 접두만(열린 이동 방지). */
export function stravaAuthorizeResponse(url: string, cookieValue: string): Response {
  if (!url.startsWith(`${STRAVA_AUTHORIZE_URL}?`)) return stravaResultResponse("unexpected");
  const h = base();
  h.set("Location", url);
  h.append("Set-Cookie", stateCookieHeader(cookieValue));
  return new Response(null, { status: 303, headers: h });
}

export function stravaJson(status: number, body: unknown): Response {
  const h = base();
  h.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers: h });
}

/** Cookie 머리글에서 state 쿠키 값만. */
export function readStateCookie(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === STRAVA_STATE_COOKIE) return v.join("=") || null;
  }
  return null;
}

/** CSRF: 상태를 바꾸는 POST는 Origin이 사이트 origin과 정확히 같아야 한다. */
export function sameOrigin(originHeader: string | null, siteOrigin: string | null): boolean {
  return siteOrigin !== null && originHeader !== null && originHeader === siteOrigin;
}
