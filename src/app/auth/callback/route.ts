/**
 * GET /auth/callback — 메일 링크 복귀. PKCE code 또는 token_hash를 세션으로 교환하고 내부 경로로만 보낸다.
 *
 * 비밀번호 재설정(type=recovery, token_hash 방식):
 *   재설정 메일 템플릿 링크는 {{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery 이다.
 *   token_hash 방식은 요청한 브라우저의 확인 열쇠(code_verifier)가 필요 없어 휴대폰 메일 앱이나 다른 브라우저에서 열어도 된다.
 *   recovery 세션은 next 값과 관계없이 늘 새 비밀번호 화면(RECOVERY_DESTINATION)으로 보낸다.
 */
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeReturnTo } from "@/lib/domain/input";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const OTP_TYPES: readonly EmailOtpType[] = ["email", "magiclink", "signup", "invite", "recovery", "email_change"];
const RECOVERY_DESTINATION = "/login/update-password";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const next = type === "recovery" ? RECOVERY_DESTINATION : safeReturnTo(url.searchParams.get("next"), "/me");
  const fail = NextResponse.redirect(new URL("/login?notice=callback_failed", url.origin));

  const supabase = await createSupabaseServerClient();
  if (!supabase) return fail;

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");

  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }
  if (!ok) return fail;

  const res = NextResponse.redirect(new URL(next, url.origin));
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  return res;
}
