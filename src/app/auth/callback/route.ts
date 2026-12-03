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
// 이메일 변경 확인(type=email_change)은 내 정보 화면 두 곳(/me/profile, /admin/profile)으로만 보낸다(계약 BE-EMAIL-CHANGE-CONTRACT-20261204).
// next가 둘 중 하나가 아니면(메일 템플릿이 next를 싣지 않는 경우 포함) /me/profile.
const EMAIL_CHANGE_PAGES = new Set(["/me/profile", "/admin/profile"]);
function emailChangePage(next: string | null): string {
  return next !== null && EMAIL_CHANGE_PAGES.has(next) ? next : "/me/profile";
}

/**
 * 양쪽 확인(Secure email change)을 켜면 지금 주소와 새 주소 링크를 모두 눌러야 바뀐다.
 * 확인이 끝났다고 단정할 수 있을 때만 confirmed: 이 확인으로 세션이 만들어졌고, 다시 읽은 사용자에게 대기 중인 새 주소(new_email)가 없을 때.
 * 그 밖(세션 없음, 사용자 읽기 실패, new_email 남음)은 모두 partial — 틀린 완료 안내를 내지 않는다.
 */
async function emailChangeOutcome(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  session: unknown,
): Promise<"email_change_confirmed" | "email_change_partial"> {
  if (!session) return "email_change_partial";
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return "email_change_partial";
    const pending = (data.user as { new_email?: unknown }).new_email;
    return typeof pending === "string" && pending !== "" ? "email_change_partial" : "email_change_confirmed";
  } catch {
    return "email_change_partial";
  }
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const isEmailChange = type === "email_change";
  const page = emailChangePage(url.searchParams.get("next"));
  const next = type === "recovery" ? RECOVERY_DESTINATION : safeReturnTo(url.searchParams.get("next"), "/me");
  const fail = NextResponse.redirect(new URL(isEmailChange ? `${page}?notice=email_change_failed` : "/login?notice=callback_failed", url.origin));

  const supabase = await createSupabaseServerClient();
  if (!supabase) return fail;

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");

  let ok = false;
  let session: unknown = null;
  if (code) {
    const r = await supabase.auth.exchangeCodeForSession(code);
    ok = !r.error;
    session = r.data?.session ?? null;
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const r = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    ok = !r.error;
    session = r.data?.session ?? null;
  }
  if (!ok) return fail;

  const dest = isEmailChange ? `${page}?notice=${await emailChangeOutcome(supabase, session)}` : next;
  const res = NextResponse.redirect(new URL(dest, url.origin));
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  return res;
}
