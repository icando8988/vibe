import "server-only";
import type {
  PublishThreadsPostParams,
  PublishThreadsPostResult,
  ThreadsApiError,
  ThreadsContainerResponse,
  ThreadsContainerStatusResponse,
  ThreadsLongLivedTokenResponse,
  ThreadsPublishResponse,
  ThreadsTokenExchangeResponse,
  ThreadsUserProfile,
} from "./types";

// 이 모듈은 서버 코드(Server Action / Route Handler)에서만 import 해야 합니다.
// Access Token이 브라우저로 절대 전달되지 않도록 여기서만 Threads API를 호출합니다.
//
// Meta App ID/Secret은 더 이상 앱(관리자) 공용 환경변수(THREADS_APP_ID/THREADS_APP_SECRET)를
// 읽지 않고, 호출부(Server Action/콜백 라우트)가 resolveApiKey()로 조회한 "본인 계정의"
// threads_app_id/threads_app_secret을 파라미터로 받는다 — Meta 앱이 Development 모드인 동안은
// 그 앱의 Tester로 등록된 계정만 OAuth를 완료할 수 있어, 공용 앱 하나로는 운영자 본인 외
// 다른 회원이 연결할 수 없었기 때문이다(threads-comment-reply와 동일한 BYOK 패턴).

const GRAPH_BASE = "https://graph.threads.net";
const AUTHORIZE_BASE = "https://threads.net/oauth/authorize";

const THREADS_SCOPES = ["threads_basic", "threads_content_publish"].join(",");

/** 게시 요청이 Meta에 도달했는지 알 수 없어 재전송하면 중복될 수 있는 결과입니다. */
export class ThreadsPublishOutcomeUnknownError extends Error {
  readonly outcomeUnknown = true;
  constructor(message = "Threads 게시 결과를 확인할 수 없습니다. 중복 방지를 위해 재시도하지 않았습니다.") {
    super(message);
    this.name = "ThreadsPublishOutcomeUnknownError";
  }
}

/**
 * Threads 연결 끊김(2026-12-05, 지휘자 배정 msg_edbe0295e135). 기준은 배포 쪽 Threads client의 classify와 같다(HTTP 401 또는 Meta 코드 190 = auth).
 * 상태 확인 반복이 이 응답을 받으면 60초 동안 묻다가 "처리 시간 초과"로 끝나던 것을, 바로 멈추고 다시 연결 안내로 바꾼다. 문구에 토큰·Meta 원문 없음.
 */
export const THREADS_CONNECTION_LOST_MESSAGE =
  "Threads 연결이 끊겼습니다(앱 연결 해제·비밀번호 변경·토큰 만료 등). 다시 시도해도 되지 않으니 「API키등록·플랫폼연동」에서 Threads를 다시 연결해 주세요.";
export class ThreadsConnectionLostError extends Error {
  constructor(status: number, code: number | null) {
    super(`${THREADS_CONNECTION_LOST_MESSAGE} (Meta 오류 ${code ?? status})`);
    this.name = "ThreadsConnectionLostError";
  }
}
/** 응답 상태·본문 → 연결 끊김이면 오류, 아니면 null */
export function threadsConnectionLost(status: number, body: unknown): ThreadsConnectionLostError | null {
  const c = (body as { error?: { code?: unknown } } | null)?.error?.code;
  const code = typeof c === "number" && Number.isInteger(c) ? c : null;
  return status === 401 || code === 190 ? new ThreadsConnectionLostError(status, code) : null;
}

export function isThreadsPublishOutcomeUnknown(error: unknown): error is ThreadsPublishOutcomeUnknownError {
  return error instanceof ThreadsPublishOutcomeUnknownError;
}

/**
 * 게시 안전 장치(BE-THREADS-PUBLISH-SAFETY, Claude-master msg_de66f7ff0b21).
 * 앞 단계(컨테이너 만들기 30초·상태 묻기 15초)와 글 주소(15초)에 시간 제한, 마지막 게시는 120초 그대로(재시도 0).
 * 실행 마감(deadlineAt)까지 남은 시간이 130초보다 적으면 마지막 게시를 보내지 않는다 — 보내지 않았으니 결과 모름이 아니다.
 */
export const THREADS_CONTAINER_TIMEOUT_MS = 30_000;
export const THREADS_STATUS_TIMEOUT_MS = 15_000;
export const THREADS_PERMALINK_TIMEOUT_MS = 15_000;
export const THREADS_FINAL_PUBLISH_TIMEOUT_MS = 120_000;
export const THREADS_MIN_TIME_FOR_FINAL_PUBLISH_MS = 130_000;
export const THREADS_PREPARE_TIMEOUT_MESSAGE =
  "Threads 미디어 준비 요청이 시간 안에 끝나지 않았습니다. 게시는 보내지 않았으니 다시 시도해 주세요.";

/** 마지막 게시를 보내지 않고 멈춘 결과입니다(남은 실행 시간 부족). Meta에 게시 요청이 가지 않았으므로 다시 보내도 중복되지 않습니다. */
export class ThreadsPublishNotSentError extends Error {
  readonly notSent = true;
  constructor(message = "남은 실행 시간이 부족해 게시를 보내지 않았습니다. 다음 실행에서 다시 시도합니다.") {
    super(message);
    this.name = "ThreadsPublishNotSentError";
  }
}
export function isThreadsPublishNotSent(error: unknown): error is ThreadsPublishNotSentError {
  return error instanceof ThreadsPublishNotSentError;
}

function isTimeoutError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** 컨테이너 만들기(게시 전): 30초 제한. 시간 초과는 한국어 안내로 바꾼다(게시는 아직 보내지 않음). */
async function postContainer(url: string, body: URLSearchParams): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(THREADS_CONTAINER_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeoutError(error)) throw new Error(THREADS_PREPARE_TIMEOUT_MESSAGE);
    throw error;
  }
  const result = await parsePostingResponse<ThreadsContainerResponse>(response);
  return result.id;
}

async function parseThreadsResponse<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) {
    const err = body as ThreadsApiError;
    throw new Error(err?.error?.message ?? `Threads API 요청이 실패했습니다. (${response.status})`);
  }
  return body as T;
}

/**
 * 게시용 응답 처리(컨테이너 만들기·게시, 2026-12-05 지휘자 승인 msg_8eb03d7256ad): 401·190이면 Meta 영어 문구 대신 다시 연결 안내.
 * 연결하는 순간의 호출(코드 교환·장기 토큰·프로필)은 원인 문구가 필요해 parseThreadsResponse 그대로.
 */
async function parsePostingResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.clone().json().catch(() => null);
    const lost = threadsConnectionLost(response.status, body);
    if (lost) throw lost;
  }
  return parseThreadsResponse<T>(response);
}

export function getThreadsAuthorizeUrl(state: string, appId: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    scope: THREADS_SCOPES,
    response_type: "code",
    state,
  });
  return `${AUTHORIZE_BASE}?${params.toString()}`;
}

export async function exchangeCodeForToken(
  code: string,
  appId: string,
  appSecret: string,
  redirectUri: string,
): Promise<ThreadsTokenExchangeResponse> {
  const form = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
  });

  const response = await fetch(`${GRAPH_BASE}/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  return parseThreadsResponse<ThreadsTokenExchangeResponse>(response);
}

export async function exchangeForLongLivedToken(
  shortLivedToken: string,
  appSecret: string,
): Promise<ThreadsLongLivedTokenResponse> {
  const params = new URLSearchParams({
    grant_type: "th_exchange_token",
    client_secret: appSecret,
    access_token: shortLivedToken,
  });

  const response = await fetch(`${GRAPH_BASE}/access_token?${params.toString()}`);
  return parseThreadsResponse<ThreadsLongLivedTokenResponse>(response);
}

export async function getThreadsUserProfile(
  accessToken: string,
): Promise<ThreadsUserProfile> {
  const params = new URLSearchParams({
    fields: "id,username",
    access_token: accessToken,
  });

  const response = await fetch(`${GRAPH_BASE}/v1.0/me?${params.toString()}`);
  return parseThreadsResponse<ThreadsUserProfile>(response);
}

async function createThreadsContainer(params: {
  accessToken: string;
  threadsUserId: string;
  text: string;
  imageUrl?: string | null;
  videoUrl?: string | null;
}): Promise<string> {
  const { accessToken, threadsUserId, text, imageUrl, videoUrl } = params;

  const mediaType = videoUrl ? "VIDEO" : imageUrl ? "IMAGE" : "TEXT";

  const body = new URLSearchParams({
    access_token: accessToken,
    text,
    media_type: mediaType,
  });
  if (videoUrl) {
    body.set("video_url", videoUrl);
  } else if (imageUrl) {
    body.set("image_url", imageUrl);
  }

  return postContainer(`${GRAPH_BASE}/v1.0/${threadsUserId}/threads`, body);
}

async function createThreadsCarouselItemContainer(params: {
  accessToken: string;
  threadsUserId: string;
  mediaType: "IMAGE" | "VIDEO";
  url: string;
}): Promise<string> {
  const { accessToken, threadsUserId, mediaType, url } = params;
  const body = new URLSearchParams({
    access_token: accessToken,
    is_carousel_item: "true",
    media_type: mediaType,
  });
  if (mediaType === "VIDEO") {
    body.set("video_url", url);
  } else {
    body.set("image_url", url);
  }

  return postContainer(`${GRAPH_BASE}/v1.0/${threadsUserId}/threads`, body);
}

async function createThreadsCarouselParentContainer(params: {
  accessToken: string;
  threadsUserId: string;
  text: string;
  children: string[];
}): Promise<string> {
  const { accessToken, threadsUserId, text, children } = params;
  const body = new URLSearchParams({
    access_token: accessToken,
    media_type: "CAROUSEL",
    children: children.join(","),
    text,
  });

  return postContainer(`${GRAPH_BASE}/v1.0/${threadsUserId}/threads`, body);
}

async function waitForContainerReady(params: {
  accessToken: string;
  creationId: string;
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<void> {
  const { accessToken, creationId, timeoutMs = 60_000, intervalMs = 2_000 } = params;
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const query = new URLSearchParams({
      fields: "status,error_message",
      access_token: accessToken,
    });
    let res: Response;
    try {
      res = await fetch(`${GRAPH_BASE}/v1.0/${creationId}?${query.toString()}`, { signal: AbortSignal.timeout(THREADS_STATUS_TIMEOUT_MS) });
    } catch (error) {
      // 상태 묻기는 게시가 아니라 다시 물어도 된다: 한 번 끊기면 전체 마감(timeoutMs) 안에서 다시 묻는다.
      if (!isTimeoutError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      continue;
    }
    if (!res.ok) {
      // 연결 끊김은 계속 물어도 되지 않는다 — 바로 멈춤. 그 밖(일시 오류 등)은 예전처럼 다시 묻는다.
      const lost = threadsConnectionLost(res.status, await res.json().catch(() => null));
      if (lost) throw lost;
    }
    if (res.ok) {
      const data = (await res.json()) as ThreadsContainerStatusResponse;
      if (data.status === "FINISHED") {
        return;
      }
      if (data.status === "ERROR") {
        throw new Error(`미디어 컨테이너 처리 실패: ${data.error_message ?? "원인을 알 수 없음"}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`미디어 컨테이너 처리 시간 초과 (${timeoutMs / 1000}초)`);
}

async function publishThreadsContainer(params: {
  accessToken: string;
  threadsUserId: string;
  creationId: string;
}): Promise<string> {
  const { accessToken, threadsUserId, creationId } = params;
  const body = new URLSearchParams({
    access_token: accessToken,
    creation_id: creationId,
  });

  // Final publish is sent exactly once. A timeout/network loss/5xx may still mean
  // Meta published it, so keep the caller's row non-retryable for human review.
  let response: Response;
  try {
    response = await fetch(`${GRAPH_BASE}/v1.0/${threadsUserId}/threads_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(THREADS_FINAL_PUBLISH_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new ThreadsPublishOutcomeUnknownError();
  }

  let result: ThreadsPublishResponse;
  try {
    result = await parsePostingResponse<ThreadsPublishResponse>(response);
  } catch (error) {
    // 2xx인데 본문을 못 읽음(게시됐을 수 있음)·5xx는 결과 모름.
    if (response.ok || response.status >= 500) throw new ThreadsPublishOutcomeUnknownError();
    throw error;
  }
  if (typeof result.id !== "string" || result.id.length === 0) {
    throw new ThreadsPublishOutcomeUnknownError();
  }
  return result.id;
}

async function getThreadsPostPermalink(params: {
  accessToken: string;
  threadsPostId: string;
}): Promise<string | null> {
  const { accessToken, threadsPostId } = params;
  const query = new URLSearchParams({
    fields: "permalink",
    access_token: accessToken,
  });

  // 게시가 이미 끝난 뒤다: 끊김·시간 초과·이상한 응답이어도 오류를 던지지 않고 주소만 비운다.
  // 예전에는 여기서 던진 오류 때문에 게시 성공이 실패로 기록되고 다시 게시할 수 있어 같은 글이 두 번 올라갈 수 있었다.
  try {
    const response = await fetch(`${GRAPH_BASE}/v1.0/${threadsPostId}?${query.toString()}`, { signal: AbortSignal.timeout(THREADS_PERMALINK_TIMEOUT_MS) });
    if (!response.ok) return null;
    const data = (await response.json()) as { permalink?: unknown } | null;
    return typeof data?.permalink === "string" && data.permalink.length > 0 ? data.permalink : null;
  } catch {
    return null;
  }
}

// 미디어 컨테이너 생성 -> (이미지/영상의 경우 처리 대기) -> 게시 -> permalink 조회 순서로 진행합니다.
// 영상은 Meta 서버 처리에 이미지보다 오래 걸리는 게 공식 문서 기준이라 타임아웃을 더 길게 준다.
// 캐러셀(Carousel)의 경우 최대 20개의 이미지/동영상을 아이템 컨테이너로 각각 생성 후 FINISHED 상태를 확인하고,
// 부모 컨테이너(children=ID1,ID2...)를 게시합니다.
export async function publishThreadsPost(
  params: PublishThreadsPostParams,
): Promise<PublishThreadsPostResult> {
  const { accessToken, threadsUserId, text, imageUrl, videoUrl, imageUrls, mediaItems, deadlineAt } = params;

  // 캐러셀 용 미디어 항목 추출 (최대 20개)
  const items: Array<{ url: string; type: "IMAGE" | "VIDEO" }> = [];

  if (mediaItems && mediaItems.length > 0) {
    for (const item of mediaItems) {
      if (item.url) {
        items.push({ url: item.url, type: item.type ?? (item.url.match(/\.(mp4|mov)(\?.*)?$/i) ? "VIDEO" : "IMAGE") });
      }
    }
  } else if (imageUrls && imageUrls.length > 0) {
    for (const url of imageUrls) {
      if (url) items.push({ url, type: "IMAGE" });
    }
  }

  // 항목이 없는 경우 단일 imageUrl/videoUrl 사용
  if (items.length === 0) {
    if (videoUrl) items.push({ url: videoUrl, type: "VIDEO" });
    else if (imageUrl) items.push({ url: imageUrl, type: "IMAGE" });
  }

  let creationId: string;

  if (items.length > 1) {
    // 2개 이상인 경우 캐러셀(CAROUSEL) 처리 (최대 20개)
    const carouselItems = items.slice(0, 20);
    const itemContainerIds: string[] = [];

    for (const item of carouselItems) {
      const childId = await createThreadsCarouselItemContainer({
        accessToken,
        threadsUserId,
        mediaType: item.type,
        url: item.url,
      });
      itemContainerIds.push(childId);
    }

    // 모든 자식 컨테이너 준비 상태 확인
    for (let i = 0; i < itemContainerIds.length; i++) {
      const childId = itemContainerIds[i]!;
      const isVideo = carouselItems[i]!.type === "VIDEO";
      await waitForContainerReady({
        accessToken,
        creationId: childId,
        timeoutMs: isVideo ? 180_000 : 60_000,
        intervalMs: isVideo ? 3_000 : 2_000,
      });
    }

    // 부모 캐러셀 컨테이너 생성
    creationId = await createThreadsCarouselParentContainer({
      accessToken,
      threadsUserId,
      text,
      children: itemContainerIds,
    });

    await waitForContainerReady({ accessToken, creationId });
  } else if (items.length === 1) {
    // 단일 미디어 처리
    const single = items[0]!;
    creationId = await createThreadsContainer({
      accessToken,
      threadsUserId,
      text,
      imageUrl: single.type === "IMAGE" ? single.url : null,
      videoUrl: single.type === "VIDEO" ? single.url : null,
    });

    if (single.type === "VIDEO") {
      await waitForContainerReady({ accessToken, creationId, timeoutMs: 180_000, intervalMs: 3_000 });
    } else if (single.type === "IMAGE") {
      await waitForContainerReady({ accessToken, creationId });
    }
  } else {
    // 텍스트 전용 포스트
    creationId = await createThreadsContainer({
      accessToken,
      threadsUserId,
      text,
    });
  }

  // 마지막 게시는 120초까지 기다릴 수 있다: 실행 마감까지 130초가 안 남았으면 보내지 않는다(보내지 않았으니 다시 시도해도 중복 아님).
  if (deadlineAt !== undefined && deadlineAt - Date.now() < THREADS_MIN_TIME_FOR_FINAL_PUBLISH_MS) {
    throw new ThreadsPublishNotSentError();
  }

  const threadsPostId = await publishThreadsContainer({
    accessToken,
    threadsUserId,
    creationId,
  });

  const permalink = await getThreadsPostPermalink({ accessToken, threadsPostId });

  return { threadsPostId, permalink: permalink ?? undefined };
}
