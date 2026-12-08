import { assertInstagramPublishOpen } from "@/server/kit-instagram/lib/instagram/publishSwitch";
import "server-only";

// 공용 기준 코드 `instagram-publish` — 기준: insta_auto_poster/src/lib/instagram/publish.ts (docs/SHARED_MODULES.md)
// 사본은 직접 고치지 않는다. 기준만 고치고 `node scripts/check-shared-modules.mjs --sync`로 사본에 반영한다.
// 인스타그램 게시(피드 1장·캐러셀 2~10장). 회원 본인 계정의 Access Token으로만 호출하며(호출부가 회원 본인 연결값을 넘김),
// 토큰은 브라우저로 보내지 않는다. 인스타그램 API는 공개된 JPEG 이미지 주소만 받는다.
// 2026-10-19 insta_auto_poster `client.ts`의 게시 부분을 그대로 옮겨 독립 파일로 만듦(동작 변경 없음).

export type InstagramAuthMethod = "facebook_login" | "instagram_login" | "unified_login";

const FACEBOOK_GRAPH_BASE = "https://graph.facebook.com/v21.0";

/** 연동 방식에 맞는 Graph API host. Facebook 로그인·통합 로그인 모두 graph.facebook.com(Instagram 로그인(BYOK)·graph.instagram.com 갈래는 2026-12-06 삭제 — 그 방식 연결은 게시 계정 고르기에서 걸러진다). */
export function graphBaseFor(method: InstagramAuthMethod): string {
  void method;
  return FACEBOOK_GRAPH_BASE;
}

// ── 연결 끊김 판정(2026-12-05, Claude-IT12master msg_b8d81979d472) ──
// 근거: Graph API 오류 처리 안내(developers.facebook.com/docs/graph-api/guides/error-handling) —
//   190(OAuthException)·102: 액세스 토큰 만료·취소·무효("새 액세스 토큰을 가져옵니다", 하위 코드 458 앱 미설치·460 비밀번호 변경·463 만료·467 잘못된 토큰 등),
//   10·200~299: 권한이 부여되지 않았거나 삭제됨.
// 통합 로그인 문서(instagram-api-with-unified-login/authentication): 고객이 비즈니스 포트폴리오에서 앱을 지우거나 인스타 계정을 다른 포트폴리오로 옮기면
//   토큰이 멈춘다 — "stop retrying and ask your client to connect again". 그래서 이 오류는 다시 보내지 않고 다시 연결 안내로 바꾼다.
// 문구는 토큰 값·Meta 원문을 담지 않는다. 기한이 지난 토큰(저장된 만료 시각)은 호출 전에 따로 막는다(카드뉴스 "연결이 만료되었습니다") — 이 문구는 "끊겼습니다".
export type InstagramConnectionLostKind = "token" | "permission";
export const INSTAGRAM_TOKEN_LOST_MESSAGE =
  "인스타그램 연결이 끊겼습니다(앱 연결 해제·비즈니스 포트폴리오 이동·비밀번호 변경 등). 다시 시도해도 되지 않으니 「API키등록·플랫폼연동」에서 인스타그램을 다시 연결해 주세요.";
export const INSTAGRAM_PERMISSION_LOST_MESSAGE =
  "인스타그램 게시 권한이 없거나 빠졌습니다. 「API키등록·플랫폼연동」에서 게시 권한(instagram_content_publish)을 허용해 인스타그램을 다시 연결해 주세요.";

export class InstagramConnectionLostError extends Error {
  readonly kind: InstagramConnectionLostKind;
  readonly code: number;
  readonly subcode: number | null;
  constructor(kind: InstagramConnectionLostKind, code: number, subcode: number | null) {
    const base = kind === "token" ? INSTAGRAM_TOKEN_LOST_MESSAGE : INSTAGRAM_PERMISSION_LOST_MESSAGE;
    super(`${base} (Meta 오류 ${code}${subcode ? `/${subcode}` : ""})`);
    this.name = "InstagramConnectionLostError";
    this.kind = kind;
    this.code = code;
    this.subcode = subcode;
  }
}

/** Graph 오류 본문 → 연결 끊김 종류. 해당 없으면 null(예전처럼 Meta 문구). */
export function classifyGraphError(body: unknown): { kind: InstagramConnectionLostKind; code: number; subcode: number | null } | null {
  const e = (body as { error?: { code?: unknown; error_subcode?: unknown } } | null)?.error;
  const code = typeof e?.code === "number" ? e.code : Number(e?.code);
  if (!Number.isInteger(code)) return null;
  const sub = typeof e?.error_subcode === "number" ? e.error_subcode : Number(e?.error_subcode);
  const subcode = Number.isInteger(sub) && sub > 0 ? sub : null;
  if (code === 190 || code === 102) return { kind: "token", code, subcode };
  if (code === 10 || (code >= 200 && code <= 299)) return { kind: "permission", code, subcode };
  return null;
}

// ── 게시 안전 장치(BE-INSTA-PUBLISH-SAFETY, Claude-master msg_de66f7ff0b21 R2) ──
// 앞 단계 시간 제한: 컨테이너 만들기 30초, 상태 묻기 15초(끊기면 전체 마감 안에서 다시 묻기), 글 주소 15초.
// 마지막 게시(media_publish)는 120초, 재시도 0(주인님 결정 12-04). 끊김·시간 초과·5xx·Meta "Timeout"·2xx인데 id 없음은
// 게시됐는지 알 수 없으니 InstagramPublishOutcomeUnknownError — 받는 쪽은 publish_unknown으로 남기고 다시 보내지 않는다.
export const INSTAGRAM_CONTAINER_TIMEOUT_MS = 30_000;
export const INSTAGRAM_STATUS_TIMEOUT_MS = 15_000;
export const INSTAGRAM_PERMALINK_TIMEOUT_MS = 15_000;
export const INSTAGRAM_FINAL_PUBLISH_TIMEOUT_MS = 120_000;
export const INSTAGRAM_PUBLISH_UNKNOWN_MESSAGE =
  "인스타그램 게시 결과를 확인할 수 없습니다(응답 없음·시간 초과). 중복 방지를 위해 다시 보내지 않았습니다. 인스타그램에서 올라갔는지 먼저 확인해 주세요.";

export class InstagramPublishOutcomeUnknownError extends Error {
  readonly outcomeUnknown = true;
  constructor(message = INSTAGRAM_PUBLISH_UNKNOWN_MESSAGE) {
    super(message);
    this.name = "InstagramPublishOutcomeUnknownError";
  }
}
export function isInstagramPublishOutcomeUnknown(error: unknown): error is InstagramPublishOutcomeUnknownError {
  return error instanceof InstagramPublishOutcomeUnknownError;
}
function isTimeoutError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

async function parseGraphResponse<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) {
    const lost = classifyGraphError(body);
    if (lost) throw new InstagramConnectionLostError(lost.kind, lost.code, lost.subcode);
    const err = body as { error?: { message?: string } };
    throw new Error(err?.error?.message ?? `Instagram/Facebook API 요청이 실패했습니다. (${response.status})`);
  }
  return body as T;
}

// Meta Graph API가 자체 서버 사정으로 이미지 컨테이너 생성/게시 요청에 "Timeout"을 그대로
// 돌려주는 경우가 있다(우리 쪽 코드 타임아웃이 아니라 Meta 응답 본문의 error.message가 문자 그대로
// "Timeout"). 이런 일시적 오류는 재시도하면 대부분 성공하므로, POST 요청 몇 개에 짧은 재시도를
// 붙인다. 무한 재시도는 route의 maxDuration 예산을 넘길 수 있어 2회로 제한한다.
async function postGraphWithRetry<T>(url: string, body: URLSearchParams, maxRetries = 2): Promise<T> {
  let lastError: Error = new Error("Graph API 요청이 실패했습니다.");
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      // 컨테이너 만들기(게시 전) 30초. 시간 초과 오류 이름·문구(TimeoutError, "...timeout")는 아래 일시 오류 재시도에 걸린다(게시 전이라 안전).
      const response = await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(INSTAGRAM_CONTAINER_TIMEOUT_MS) });
      return await parseGraphResponse<T>(response);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      // 연결 끊김·권한 빠짐은 다시 보내도 되지 않는다(재시도 0)
      if (lastError instanceof InstagramConnectionLostError) throw lastError;
      const isTransient = /timeout/i.test(lastError.message);
      if (!isTransient || attempt === maxRetries) throw lastError;
      await new Promise((resolve) => setTimeout(resolve, 1_500 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function createImageContainer(params: { graphBase: string; accessToken: string; igUserId: string; imageUrl: string; caption: string }): Promise<string> {
  const body = new URLSearchParams({ access_token: params.accessToken, image_url: params.imageUrl, caption: params.caption });
  const data = await postGraphWithRetry<{ id: string }>(`${params.graphBase}/${params.igUserId}/media`, body);
  return data.id;
}

// 이미지 컨테이너는 Meta 서버에서 비동기로 처리되며, 고정 대기시간만으로는
// 처리가 안 끝난 상태에서 게시를 시도해 실패하는 경우가 있다 (docs/PLATFORM_PATTERNS.md §7 참고).
// status_code가 FINISHED가 될 때까지 폴링한다.
async function waitForContainerReady(params: { graphBase: string; accessToken: string; creationId: string; timeoutMs?: number; intervalMs?: number }): Promise<void> {
  const { graphBase, accessToken, creationId, timeoutMs = 60_000, intervalMs = 2_000 } = params;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let response: Response;
    try {
      response = await fetch(`${graphBase}/${creationId}?fields=status_code&access_token=${accessToken}`, { signal: AbortSignal.timeout(INSTAGRAM_STATUS_TIMEOUT_MS) });
    } catch (error) {
      // 상태 묻기는 게시가 아니라 다시 물어도 된다: 한 번 끊기면 전체 마감 안에서 다시 묻는다.
      if (!isTimeoutError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      continue;
    }
    const data = await parseGraphResponse<{ status_code: string }>(response);
    if (data.status_code === "FINISHED") return;
    if (data.status_code === "ERROR" || data.status_code === "EXPIRED") {
      throw new Error(`인스타그램 미디어 처리에 실패했습니다. (${data.status_code})`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("인스타그램 미디어 처리가 너무 오래 걸려 게시를 중단했습니다. 잠시 후 다시 시도해주세요.");
}

async function publishContainer(params: { graphBase: string; accessToken: string; igUserId: string; creationId: string }): Promise<string> {
  const body = new URLSearchParams({ access_token: params.accessToken, creation_id: params.creationId });
  // 이식(주인님 결정 2026-12-04 "게시는 다시 보내지 않기"): media_publish는 시간 초과여도 다시 보내지 않는다(재시도 0).
  // Meta가 "Timeout"을 돌려줘도 실제로는 게시됐을 수 있어, 다시 보내면 같은 글이 두 번 올라갈 수 있다. 실패는 그대로 실패로 남긴다.
  // 컨테이너 만들기·상태 확인 같은 앞 단계는 게시가 아니므로 원본 재시도를 그대로 둔다.
  // R2: 120초 제한, 결과를 모르는 경우는 InstagramPublishOutcomeUnknownError(위 설명). 연결 끊김·권한 빠짐은 그대로 다시 연결 안내.
  let response: Response;
  try {
    response = await fetch(`${params.graphBase}/${params.igUserId}/media_publish`, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(INSTAGRAM_FINAL_PUBLISH_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new InstagramPublishOutcomeUnknownError();
  }
  const parsed: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const lost = classifyGraphError(parsed);
    if (lost) throw new InstagramConnectionLostError(lost.kind, lost.code, lost.subcode);
    const metaError = (parsed as { error?: { message?: unknown; is_transient?: unknown } } | undefined)?.error;
    const metaMessage = typeof metaError?.message === "string" ? metaError.message : "";
    // 5xx·본문 없음·Meta 자체 "Timeout"·일시 오류 표시는 Meta 쪽에서 게시됐을 수 있다.
    if (response.status >= 500 || parsed === undefined || /timeout/i.test(metaMessage) || metaError?.is_transient === true) {
      throw new InstagramPublishOutcomeUnknownError();
    }
    throw new Error(metaMessage || `Instagram/Facebook API 요청이 실패했습니다. (${response.status})`);
  }
  const id = (parsed as { id?: unknown } | undefined)?.id;
  // 2xx인데 본문을 못 읽거나 id가 없음 → 게시됐을 수 있음
  if (typeof id !== "string" || id.length === 0) throw new InstagramPublishOutcomeUnknownError();
  return id;
}

async function getPermalink(params: { graphBase: string; accessToken: string; mediaId: string }): Promise<string> {
  const response = await fetch(`${params.graphBase}/${params.mediaId}?fields=permalink&access_token=${params.accessToken}`, { signal: AbortSignal.timeout(INSTAGRAM_PERMALINK_TIMEOUT_MS) });
  const data = await parseGraphResponse<{ permalink: string }>(response);
  return data.permalink;
}

// 2026-12-05(Tester 참고 → CC-BACKEND-01): media_publish가 미디어 id를 돌려준 뒤에는 글이 이미 인스타에 올라간 것이다.
// 그 뒤 글 주소 조회만 실패하면(연결 끊김·네트워크 등) 예전에는 전체를 실패로 보고해, 다시 올리면 같은 글이 두 번 올라갈 수 있었다.
// 이제 게시는 성공으로 두고 주소만 빈 값("")으로 돌려준다 — 받는 쪽은 빈 주소면 링크를 숨기고 "주소 확인 못 함" 안내를 남긴다.
async function permalinkOrEmpty(params: { graphBase: string; accessToken: string; mediaId: string }): Promise<string> {
  try {
    return (await getPermalink(params)) || "";
  } catch {
    return "";
  }
}

export interface PublishInstagramPostInput {
  /** 이식: 게시하는 회원(관리자) id — 운영 게시 스위치 확인용(필수) */
  actorId: string;
  graphBase: string;
  accessToken: string;
  igUserId: string;
  imageUrl: string;
  caption: string;
}

export interface PublishInstagramPostResult {
  mediaId: string;
  /** 게시 뒤 주소 조회가 실패하면 ""(게시는 성공) */
  permalink: string;
}

/** 피드 이미지 게시: 컨테이너 생성 -> 처리 완료(FINISHED) 대기(폴링) -> 게시 -> permalink 조회. */
export async function publishInstagramPost(input: PublishInstagramPostInput): Promise<PublishInstagramPostResult> {
  // 이식: 운영 게시 스위치(global + instagram)가 모두 켜졌을 때만 Graph API를 부른다(컨테이너 생성 전)
  await assertInstagramPublishOpen(input.actorId);
  const creationId = await createImageContainer(input);
  await waitForContainerReady({ graphBase: input.graphBase, accessToken: input.accessToken, creationId });
  const mediaId = await publishContainer({ graphBase: input.graphBase, accessToken: input.accessToken, igUserId: input.igUserId, creationId });
  const permalink = await permalinkOrEmpty({ graphBase: input.graphBase, accessToken: input.accessToken, mediaId });
  return { mediaId, permalink };
}

// 카드뉴스(캐러셀) 게시. Graph API 규칙: 이미지마다 is_carousel_item=true로 하위(item) 컨테이너를 먼저 만든 뒤,
// 부모 컨테이너를 media_type=CAROUSEL + children=[하위 컨테이너 id들]로 만들어 게시한다.
async function createCarouselItemContainer(params: { graphBase: string; accessToken: string; igUserId: string; imageUrl: string }): Promise<string> {
  const body = new URLSearchParams({ access_token: params.accessToken, image_url: params.imageUrl, is_carousel_item: "true" });
  const data = await postGraphWithRetry<{ id: string }>(`${params.graphBase}/${params.igUserId}/media`, body);
  return data.id;
}

async function createCarouselParentContainer(params: { graphBase: string; accessToken: string; igUserId: string; childrenIds: string[]; caption: string }): Promise<string> {
  const body = new URLSearchParams({
    access_token: params.accessToken,
    media_type: "CAROUSEL",
    children: params.childrenIds.join(","),
    caption: params.caption,
  });
  const data = await postGraphWithRetry<{ id: string }>(`${params.graphBase}/${params.igUserId}/media`, body);
  return data.id;
}

export interface PublishInstagramCarouselInput {
  /** 이식: 게시하는 회원(관리자) id — 운영 게시 스위치 확인용(필수) */
  actorId: string;
  graphBase: string;
  accessToken: string;
  igUserId: string;
  imageUrls: string[];
  caption: string;
}

/**
 * 카드뉴스(캐러셀) 게시: 이미지마다 하위 컨테이너 생성+처리 대기 -> 부모(CAROUSEL) 컨테이너
 * 생성+처리 대기 -> 게시 -> permalink 조회. 이미지 2~10장을 지원한다(Graph API 제약과 동일).
 */
export async function publishInstagramCarousel(input: PublishInstagramCarouselInput): Promise<PublishInstagramPostResult> {
  // 이식: 운영 게시 스위치(global + instagram)가 모두 켜졌을 때만 Graph API를 부른다(컨테이너 생성 전)
  await assertInstagramPublishOpen(input.actorId);
  const childrenIds: string[] = [];
  for (const imageUrl of input.imageUrls) {
    const itemId = await createCarouselItemContainer({ graphBase: input.graphBase, accessToken: input.accessToken, igUserId: input.igUserId, imageUrl });
    await waitForContainerReady({ graphBase: input.graphBase, accessToken: input.accessToken, creationId: itemId });
    childrenIds.push(itemId);
  }
  const parentId = await createCarouselParentContainer({ graphBase: input.graphBase, accessToken: input.accessToken, igUserId: input.igUserId, childrenIds, caption: input.caption });
  await waitForContainerReady({ graphBase: input.graphBase, accessToken: input.accessToken, creationId: parentId });
  const mediaId = await publishContainer({ graphBase: input.graphBase, accessToken: input.accessToken, igUserId: input.igUserId, creationId: parentId });
  const permalink = await permalinkOrEmpty({ graphBase: input.graphBase, accessToken: input.accessToken, mediaId });
  return { mediaId, permalink };
}
