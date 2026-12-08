import "server-only";
import type { InstagramAuthMethod } from "@/server/kit-instagram/types/database.types";
import { timedFetch, META_LOGIN_TIMEOUT_MS, META_LOGIN_TIMEOUT_MESSAGE } from "@/server/http/timed-fetch";

// 이 모듈은 서버 코드에서만 import 해야 한다. Access Token이 브라우저로 전달되지 않도록
// 여기서만 Instagram/Facebook Graph API(Meta)를 호출한다.
//
// 연동 방식: facebook_login(아래 1)과 unified_login(아래 1-b). Instagram 로그인(BYOK) 방식은 2026-12-06 주인님 지시로 삭제했다
// (DB check 제약의 'instagram_login' 값은 그대로 — 남아도 해 없음, 이 값으로 저장된 연결은 읽는 쪽에서 연결 없음으로 본다).
// 1) facebook_login — 회원 본인 Meta 앱(App ID/Secret)으로 Facebook 로그인 후
//    연결된 Facebook 페이지의 인스타그램 비즈니스 계정을 찾는 방식. 2026-10-09부터 운영자 공용
//    앱(META_APP_ID/SECRET 환경변수)은 쓰지 않는다 — 최상위 규칙(docs/TOP_RULE_PERSONAL_ACCOUNT_API.md).
//    앱 ID/Secret은 호출부가 회원 본인 키(user_api_keys)에서 읽어 넘긴다.
export type { InstagramAuthMethod };

// 게시 함수·graphBaseFor는 공용 기준 코드 publish.ts로 옮겼다(2026-10-19, 동작 같음). 기존 import 호환을 위해 다시 내보낸다.
export { graphBaseFor, publishInstagramPost, publishInstagramCarousel, isInstagramPublishOutcomeUnknown, InstagramPublishOutcomeUnknownError } from "./publish";
export type { PublishInstagramPostInput, PublishInstagramPostResult, PublishInstagramCarouselInput } from "./publish";

/** 로그인 요청 한 번에 15초(시간 제한 2026-12-09). 넘으면 다시 연결 안내. 게시 요청은 publish.ts가 따로 맡는다. */
function metaLoginFetch(url: string): Promise<Response> {
  return timedFetch(url, undefined, META_LOGIN_TIMEOUT_MS, META_LOGIN_TIMEOUT_MESSAGE);
}

async function parseGraphResponse<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) {
    const err = body as { error?: { message?: string } };
    throw new Error(err?.error?.message ?? `Instagram/Facebook API 요청이 실패했습니다. (${response.status})`);
  }
  return body as T;
}

// ─────────────────────────────────────────────────────────────
// 1) facebook_login — 회원 본인 Meta 앱 + Facebook 페이지 방식

const FACEBOOK_GRAPH_VERSION = "v21.0";
const FACEBOOK_GRAPH_BASE = `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}`;
const FACEBOOK_AUTHORIZE_BASE = "https://www.facebook.com/v21.0/dialog/oauth";

// 주의: Meta 콘솔 "필수 권한 추가" 화면엔 "instagram_content_publishing"으로 표시되지만,
// 이건 UI 설명 라벨일 뿐이고 실제 OAuth scope 파라미터 값은 "instagram_content_publish"다
// (ing 없음). 콘솔 표기를 그대로 썼다가 "Invalid Scope" 에러가 났던 적이 있어 남겨둔다 (shots에서 확인됨).
// 설정 화면 "한눈에 보기"가 이 값을 그대로 보여 준다(안내와 실제 요청이 같게, 2026-12-05).
export const FACEBOOK_INSTAGRAM_SCOPES = [
  "instagram_basic",
  "instagram_content_publish",
  "pages_show_list",
  "pages_read_engagement",
  "business_management",
].join(",");

export function getFacebookAuthorizeUrl(state: string, appId: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    scope: FACEBOOK_INSTAGRAM_SCOPES,
    response_type: "code",
    state,
  });
  return `${FACEBOOK_AUTHORIZE_BASE}?${params.toString()}`;
}

export async function exchangeFacebookCode(code: string, appId: string, appSecret: string, redirectUri: string): Promise<string> {
  const params = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  });
  const response = await metaLoginFetch(`${FACEBOOK_GRAPH_BASE}/oauth/access_token?${params.toString()}`);
  const data = await parseGraphResponse<{ access_token: string }>(response);
  return data.access_token;
}

/** 60일짜리 장기 토큰으로 교환한다. */
export async function exchangeForLongLivedFacebookToken(shortLivedToken: string, appId: string, appSecret: string): Promise<{
  accessToken: string;
  expiresInSeconds: number;
}> {
  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortLivedToken,
  });
  const response = await metaLoginFetch(`${FACEBOOK_GRAPH_BASE}/oauth/access_token?${params.toString()}`);
  const data = await parseGraphResponse<{ access_token: string; expires_in: number }>(response);
  return { accessToken: data.access_token, expiresInSeconds: data.expires_in };
}

export interface InstagramBusinessAccount {
  pageId: string;
  pageName: string;
  igUserId: string;
  igUsername: string;
}

/**
 * 이 Facebook 계정에 연결된 페이지들 중, 인스타그램 비즈니스 계정이 연결된 페이지를 전부 찾는다.
 * 페이지를 여러 개 관리하는 사용자가 있을 수 있어(각각 다른 인스타그램 계정과 연결) 첫 번째 것만
 * 자동으로 고르지 않고, 후보 전체를 반환해서 사용자가 직접 선택하게 한다 (accounts/select 페이지 참고).
 */
export async function findInstagramBusinessAccounts(userAccessToken: string): Promise<InstagramBusinessAccount[]> {
  const pagesRes = await metaLoginFetch(`${FACEBOOK_GRAPH_BASE}/me/accounts?access_token=${userAccessToken}`);
  const pages = await parseGraphResponse<{ data: { id: string; access_token: string; name: string }[] }>(pagesRes);

  const results: InstagramBusinessAccount[] = [];
  for (const page of pages.data ?? []) {
    const igRes = await metaLoginFetch(
      `${FACEBOOK_GRAPH_BASE}/${page.id}?fields=instagram_business_account&access_token=${page.access_token}`,
    );
    const igData = await parseGraphResponse<{ instagram_business_account?: { id: string } }>(igRes);
    const igUserId = igData.instagram_business_account?.id;
    if (igUserId) {
      const usernameRes = await metaLoginFetch(
        `${FACEBOOK_GRAPH_BASE}/${igUserId}?fields=username&access_token=${page.access_token}`,
      );
      const usernameData = await parseGraphResponse<{ username: string }>(usernameRes);
      results.push({ pageId: page.id, pageName: page.name, igUserId, igUsername: usernameData.username });
    }
  }

  if (results.length === 0) {
    throw new Error(
      "연결된 Facebook 페이지에서 인스타그램 비즈니스 계정을 찾지 못했습니다. 인스타그램 계정이 비즈니스/크리에이터 계정으로 전환되어 있고 Facebook 페이지와 연결되어 있는지 확인해주세요.",
    );
  }
  return results;
}

// ─────────────────────────────────────────────────────────────
// 1-b) unified_login — Meta "API setup with Unified login"(2026-12-05, 주인님 결정: Facebook 로그인·통합 로그인 둘 다 사용)
// 근거(공식 문서 developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login — get-started·authentication):
//  - 비즈니스용 Facebook 로그인 구성이고 그 ID가 config_id. 로그인 창은 scope 대신 config_id(권한은 구성에 들어 있음).
//  - Meta 앱 ID·시크릿(Instagram 앱 ID 아님)으로 코드를 교환하면 비즈니스 통합 시스템 사용자 토큰 — 60일 교환이 필요 없다.
//  - /me는 시스템 사용자를 돌려주므로 인스타 계정은 /me/assigned_instagram_accounts?fields=id,username로 찾는다(페이지 불필요).
//  - 게시는 같은 토큰으로 graph.facebook.com /{ig-id}/media·/media_publish(graphBaseFor("unified_login")).
const UNIFIED_GRAPH_VERSION = "v27.0"; // 공식 예시 버전
const UNIFIED_GRAPH_BASE = `https://graph.facebook.com/${UNIFIED_GRAPH_VERSION}`;
const UNIFIED_AUTHORIZE_BASE = `https://www.facebook.com/${UNIFIED_GRAPH_VERSION}/dialog/oauth`;
/** 구성 ID 형식(숫자). 공식 문서에 길이 명시 없음 — 앱 ID와 같은 규칙(공용 키 저장소 pattern과 같음). */
export const UNIFIED_CONFIG_ID_PATTERN = /^[0-9]{5,32}$/;
/** 통합 로그인 구성에 넣어야 하는 게시 권한(공식 content-publishing 표의 Unified 열). */
export const UNIFIED_LOGIN_PUBLISH_SCOPES = ["instagram_basic", "instagram_content_publish"] as const;

export function getUnifiedAuthorizeUrl(state: string, appId: string, configId: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: appId,
    config_id: configId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
  });
  return `${UNIFIED_AUTHORIZE_BASE}?${params.toString()}`;
}

/** 코드 → 시스템 사용자 토큰. expires_in이 오면 그 값(초), 없거나 0이면 null(만료 없음). */
export async function exchangeUnifiedCode(
  code: string,
  appId: string,
  appSecret: string,
  redirectUri: string,
): Promise<{ accessToken: string; expiresInSeconds: number | null }> {
  const params = new URLSearchParams({ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code });
  const response = await metaLoginFetch(`${UNIFIED_GRAPH_BASE}/oauth/access_token?${params.toString()}`);
  const data = await parseGraphResponse<{ access_token?: string; expires_in?: number }>(response);
  if (!data.access_token) throw new Error("통합 로그인 토큰을 받지 못했습니다. 다시 연결해 주세요.");
  const exp = Number(data.expires_in);
  return { accessToken: data.access_token, expiresInSeconds: Number.isFinite(exp) && exp > 0 ? exp : null };
}

/** 이 토큰에 맡겨진 인스타 계정 전부(한 토큰이 여러 계정을 덮을 수 있음). 선택 화면 후보 모양(pageId=igUserId, pageName="")으로 돌려준다. */
export async function findUnifiedInstagramAccounts(accessToken: string): Promise<InstagramBusinessAccount[]> {
  const results: InstagramBusinessAccount[] = [];
  let url: string | null = `${UNIFIED_GRAPH_BASE}/me/assigned_instagram_accounts?fields=id,username&limit=100&access_token=${encodeURIComponent(accessToken)}`;
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await metaLoginFetch(url);
    const body: { data?: { id?: string; username?: string }[]; paging?: { next?: string } } = await parseGraphResponse(res);
    for (const a of body.data ?? []) {
      if (a.id) results.push({ pageId: a.id, pageName: "", igUserId: a.id, igUsername: a.username ?? "" });
    }
    url = typeof body.paging?.next === "string" && body.paging.next.startsWith(`${UNIFIED_GRAPH_BASE}/`) ? body.paging.next : null;
  }
  if (results.length === 0) {
    throw new Error(
      "통합 로그인으로 맡겨진 인스타그램 계정을 찾지 못했습니다. 로그인 창에서 인스타그램 계정을 골랐는지, 통합 로그인 구성에 instagram_basic·instagram_content_publish 권한이 있는지 확인해 주세요.",
    );
  }
  return results;
}
