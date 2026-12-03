/**
 * 관리자 비밀번호 변경 전 현재 비밀번호 재확인(Master msg_c40348778b9c, Tester msg_1094343942ae 후속).
 *
 * 사용자 브라우저의 인증 쿠키를 읽지도 쓰지도 않는 일회용 클라이언트로 확인한다.
 * - 확인이 실패하거나 다른 계정이 돌아와도 원래 로그인 쿠키는 그대로다.
 * - 확인용으로 생긴 임시 세션은 바로 그 세션만 끝낸다(scope local, 원래 세션과 다른 기기 세션은 그대로).
 * - 비밀번호와 이메일은 기록하지 않는다.
 */
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseConfigFromEnv } from "@/lib/supabase/config";

export type CurrentPasswordCheck = "ok" | "wrong" | "mismatch" | "rate_limited" | "unavailable";

function isRateLimited(error: { status?: number; code?: string }): boolean {
  return error.status === 429 || error.code === "over_request_rate_limit";
}

export async function verifyCurrentPassword(
  email: string,
  password: string,
  expectedUserId: string,
): Promise<CurrentPasswordCheck> {
  const config = supabaseConfigFromEnv();
  if (!config) return "unavailable";
  const client = createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  try {
    if (error) return isRateLimited(error) ? "rate_limited" : "wrong";
    return data.user?.id === expectedUserId ? "ok" : "mismatch";
  } finally {
    if (data?.session) {
      await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    }
  }
}
