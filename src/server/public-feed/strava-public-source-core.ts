/**
 * HOME-STRAVA 공개 읽기 — 순수 판정부(계약 BE-STRAVA-PUBLIC-CONTRACT r2).
 * - DB 공개 함수 strava_public_snapshot()(anon 실행) 한 번만 부른다. 표를 직접 읽지 않는다. 인자도 넘기지 않는다.
 * - 연결 설정 없음·오류·예외·시간 초과(3초)·모양 틀림은 모두 null(홈은 구역만 숨기고 다른 구역은 그대로).
 * - 서버 Strava 모듈(토큰·키 다루는 곳)은 부르지 않는다.
 */
import { parseStravaPublic, type StravaPublicSnapshot } from "@/lib/content/strava-public";

export const STRAVA_PUBLIC_RPC = "strava_public_snapshot";
export const STRAVA_PUBLIC_TIMEOUT_MS = 3_000;

export type StravaPublicRpcClient = {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function loadStravaPublic(
  getClient: () => StravaPublicRpcClient | null,
  timeoutMs: number = STRAVA_PUBLIC_TIMEOUT_MS,
): Promise<StravaPublicSnapshot | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const client = getClient();
    if (!client) return null;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const r = await Promise.race([Promise.resolve(client.rpc(STRAVA_PUBLIC_RPC)), timeout]);
    if (!r || r.error) return null;
    return parseStravaPublic(r.data);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
