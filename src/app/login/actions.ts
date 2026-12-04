"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { showAdminEntry } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
import {
  buildEmailRedirect,
  normalizeEmail,
  resolveSiteOrigin,
  validatePassword,
  type LoginMode,
  type LoginNotice,
} from "@/lib/auth/email-login";
import { safeReturnTo } from "@/lib/domain/input";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasRequiredSignupConsents } from "./signup-consent-guard";
import { issueSignupConsentToken, signupConsentMetadata } from "./signup-consent-token";

// 비밀번호·이메일 원문은 URL·로그에 남기지 않는다. 결과는 허용 목록 notice 코드로만 전달한다.

function loginUrl(notice: LoginNotice, returnTo: string, mode: LoginMode = "login", preserveMe = false): string {
  const q = new URLSearchParams({ notice });
  if (mode !== "login") q.set("mode", mode);
  if (returnTo && (returnTo !== "/me" || preserveMe)) q.set("returnTo", returnTo);
  return `/login?${q.toString()}`;
}

async function siteOrigin(): Promise<string | null> {
  const h = await headers();
  return resolveSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL, h.get("origin"));
}

function isRateLimited(error: { status?: number; code?: string }): boolean {
  return error.status === 429 || error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit";
}

/** 로그인. 계정 없음·비밀번호 틀림은 같은 안내로 처리한다. */
export async function signInWithPassword(formData: FormData): Promise<void> {
  const returnTo = safeReturnTo(formData.get("returnTo"), "");
  const failLogin = (notice: LoginNotice) => redirect(loginUrl(notice, returnTo, "login", true));
  const email = normalizeEmail(formData.get("email"));
  const password = formData.get("password");
  if (!email) return failLogin("invalid_email");
  if (typeof password !== "string" || password.length === 0 || password.length > 1024) {
    return failLogin("invalid_login");
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return failLogin("unavailable");

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === "email_not_confirmed") return failLogin("email_not_confirmed");
    if (isRateLimited(error)) return failLogin("rate_limited");
    if (error.code === "invalid_credentials" || error.status === 400) return failLogin("invalid_login");
    return failLogin("unavailable");
  }
  if (returnTo) redirect(returnTo);
  redirect(showAdminEntry(await getViewer()) ? "/admin" : "/me");
}

/** 회원가입. 메일 인증 후 로그인된다. 이미 있는 주소인지는 응답으로 드러내지 않는다. */
export async function signUpWithPassword(formData: FormData): Promise<void> {
  const returnTo = safeReturnTo(formData.get("returnTo"), "/me");
  const email = normalizeEmail(formData.get("email"));
  const password = validatePassword(formData.get("password"));
  if (!email) redirect(loginUrl("invalid_email", returnTo, "signup"));
  if (!password) redirect(loginUrl("invalid_password", returnTo, "signup"));
  if (formData.get("passwordConfirm") !== password) redirect(loginUrl("password_mismatch", returnTo, "signup"));
  // 필수 동의 세 칸이 모두 체크된 값으로 왔을 때만 가입 요청을 보낸다. 빠짐·다른 값·중복은 signUp 없이 되돌린다.
  if (!hasRequiredSignupConsents(formData)) redirect(loginUrl("consent_required", returnTo, "signup"));

  const supabase = await createSupabaseServerClient();
  const origin = await siteOrigin();
  // 서버 키 클라이언트(server-only)는 가입 때만 불러온다(로그인 화면 모듈 그래프에 올리지 않음).
  const { createSupabaseServiceClient } = await import("@/lib/supabase/admin");
  const service = createSupabaseServiceClient();
  if (!supabase || !origin || !service) redirect(loginUrl("unavailable", returnTo, "signup"));
  // 동의 검사를 통과한 이 이메일에만 쓰이는 일회용 근거를 서버 키로 발급한다(DB엔 해시만, 15분, 한 번만).
  const consentToken = await issueSignupConsentToken(service, email);
  if (!consentToken) redirect(loginUrl("unavailable", returnTo, "signup"));

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // 양식 값이 아니라 서버가 발급한 동의 근거 하나만 싣는다(가입 직전 훅이 사용 처리, DB가 회원에 연결, 묶음 C R3).
    options: { emailRedirectTo: buildEmailRedirect(origin, returnTo), data: signupConsentMetadata(consentToken) },
  });
  if (error) {
    if (error.code === "weak_password") redirect(loginUrl("invalid_password", returnTo, "signup"));
    if (isRateLimited(error)) redirect(loginUrl("rate_limited", returnTo, "signup"));
    // user_already_exists(메일 인증을 끈 경우) 등도 구분 없이 같은 안내
    if (error.status !== 400 && error.status !== 422) redirect(loginUrl("unavailable", returnTo, "signup"));
  }
  // 메일 인증을 끈 설정이면 바로 세션이 생긴다.
  if (!error && data.session) redirect(returnTo);
  redirect(loginUrl("signup_sent", returnTo));
}

/** 비밀번호 재설정 메일. 계정 존재 여부와 관계없이 같은 안내. */
export async function requestPasswordReset(formData: FormData): Promise<void> {
  const email = normalizeEmail(formData.get("email"));
  if (!email) redirect(loginUrl("invalid_email", "/me", "reset"));

  const supabase = await createSupabaseServerClient();
  const origin = await siteOrigin();
  if (!supabase || !origin) redirect(loginUrl("unavailable", "/me", "reset"));

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: buildEmailRedirect(origin, "/login/update-password"),
  });
  if (error && isRateLimited(error)) redirect(loginUrl("rate_limited", "/me", "reset"));
  if (error && error.status !== 400 && error.status !== 422) redirect(loginUrl("unavailable", "/me", "reset"));
  redirect(loginUrl("reset_sent", "/me"));
}

/** 재설정 링크로 로그인된 상태에서 새 비밀번호 저장. */
export async function updatePassword(formData: FormData): Promise<void> {
  const password = validatePassword(formData.get("password"));
  if (!password) redirect("/login/update-password?notice=invalid_password");
  if (formData.get("passwordConfirm") !== password) redirect("/login/update-password?notice=password_mismatch");

  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/login/update-password?notice=unavailable");
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login?notice=callback_failed");

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "weak_password" || error.code === "same_password") {
      redirect("/login/update-password?notice=invalid_password");
    }
    redirect("/login/update-password?notice=unavailable");
  }
  redirect("/me");
}
