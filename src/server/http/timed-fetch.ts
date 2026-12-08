import "server-only";

/**
 * 바깥 요청 시간 제한(BE-LOGIN-AI-TIMEOUT, Claude-master msg_c238412cac95, 2026-12-09).
 * 응답 본문까지 이 안에서 다 읽고 같은 내용의 Response로 돌려준다 — 본문을 읽다가 끊겨도 같은 안내로 끝난다.
 * 시간이 넘거나 연결이 끊기면 `timeoutMessage`로 Error를 던진다(호출부의 기존 오류 처리를 그대로 탄다).
 * 게시 요청에는 쓰지 않는다(마지막 게시는 결과 모름 처리가 따로 있음, 재시도 0). 로그인·AI처럼 끊겨도 다시 하면 되는 요청용.
 */
export class TimedFetchError extends Error {
  readonly reason: "timeout" | "network";
  constructor(message: string, reason: "timeout" | "network") {
    super(message);
    this.name = "TimedFetchError";
    this.reason = reason;
  }
}

export async function timedFetch(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal });
    const body = await res.arrayBuffer();
    return new Response(res.status === 204 || res.status === 304 ? null : body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  } catch (error) {
    if (signal.aborted) throw new TimedFetchError(timeoutMessage, "timeout");
    if (error instanceof TypeError) throw new TimedFetchError(timeoutMessage, "network");
    throw error;
  }
}

export function isTimedFetchError(error: unknown): error is TimedFetchError {
  return error instanceof TimedFetchError;
}

/** 인스타 로그인(Meta 토큰 교환·계정 조회) 한 번에 기다리는 시간 */
export const META_LOGIN_TIMEOUT_MS = 15_000;
export const META_LOGIN_TIMEOUT_MESSAGE = "인스타그램(Meta) 응답이 늦어 연결을 마치지 못했습니다. 잠시 뒤 다시 연결해 주세요.";

/** OpenAI 요청 한도: 짧은 글(출력 1,200토큰 이하)은 공용 AI(src/server/ai/content-json.ts)와 같은 60초 */
export const OPENAI_SHORT_TIMEOUT_MS = 60_000;
/** 긴 글(출력 3,000토큰) */
export const OPENAI_LONG_TIMEOUT_MS = 90_000;
/** 글감 후보 여러 개를 한 번에(출력 최대 14,000토큰). 부르는 화면 실행 한도 300초 안 */
export const OPENAI_BATCH_TIMEOUT_MS = 240_000;
/** 짧은 캡션 이어쓰기(실패하면 원본 유지) */
export const OPENAI_EXPAND_TIMEOUT_MS = 45_000;
export const AI_TIMEOUT_MESSAGE = "AI 응답이 늦어 중단했습니다. 잠시 뒤 다시 시도해 주세요.";
