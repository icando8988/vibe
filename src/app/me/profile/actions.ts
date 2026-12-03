"use server";

/**
 * 내 정보(/me/profile) 서버 동작. 로그인한 본인이면 승인 여부와 관계없이 쓸 수 있다.
 * 계약: BE-MEMBER-PROFILE-CONTRACT-20261203-CC-BACKEND-01.md. 결과는 허용 목록 notice만 주소에 싣는다(이름·번호·비밀번호 없음).
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { normalizeEmail, resolveSiteOrigin, validatePassword } from "@/lib/auth/email-login";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { verifyCurrentPassword } from "@/server/admin-profile/verify-password";
import { saveMyContact } from "@/server/member-profile/service";

const PAGE = "/me/profile";
const LOGIN = "/login?returnTo=%2Fme%2Fprofile";

export async function saveMyProfileAction(formData: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== "member") redirect(LOGIN);
  const notice = await saveMyContact(formData);
  redirect(`${PAGE}?notice=${notice}`);
}

/** 회원 본인 비밀번호 변경. 관리자 화면(changeAdminPassword)과 같은 순서: 새 비밀번호 검사 → 현재 비밀번호를 쿠키 없는 일회용 client로 확인(같은 사용자일 때만) → 세션 client로 updateUser. */
export async function changeMyPasswordAction(formData: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== "member") redirect(LOGIN);

  const current = formData.get("currentPassword");
  const password = validatePassword(formData.get("newPassword"));
  if (typeof current !== "string" || current.length === 0) redirect(`${PAGE}?notice=current_required`);
  if (!password) redirect(`${PAGE}?notice=invalid_password`);
  if (formData.get("newPasswordConfirm") !== password) redirect(`${PAGE}?notice=password_mismatch`);
  if (password === current) redirect(`${PAGE}?notice=invalid_password`);

  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect(`${PAGE}?notice=password_failed`);
  const { data: auth } = await supabase.auth.getUser();
  const email = auth.user?.id === viewer.userId ? auth.user.email : null;
  if (!email) redirect(`${PAGE}?notice=password_failed`);

  const check = await verifyCurrentPassword(email, current, viewer.userId);
  if (check === "wrong") redirect(`${PAGE}?notice=current_wrong`);
  if (check === "rate_limited") redirect(`${PAGE}?notice=rate_limited`);
  if (check !== "ok") redirect(`${PAGE}?notice=password_failed`);

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "weak_password" || error.code === "same_password") redirect(`${PAGE}?notice=invalid_password`);
    redirect(`${PAGE}?notice=password_failed`);
  }
  redirect(`${PAGE}?notice=password_saved`);
}

const EMAIL_RETURN = new Set(["/admin/profile", "/me/profile"]);

/**
 * 로그인 이메일 변경 요청(계약 BE-EMAIL-CHANGE-CONTRACT-20261204). 관리자 화면도 이 함수를 쓴다.
 * 순서: 로그인 확인 → 새 이메일 형식·같은 주소 → 현재 비밀번호 재인증(쿠키 분리, 같은 사용자만) → updateUser(email).
 * 확인 메일 링크를 누르기 전까지 로그인 주소는 그대로다. 주소·비밀번호는 주소창·로그에 싣지 않는다.
 */
export async function requestEmailChangeAction(formData: FormData): Promise<void> {
  const rawReturn = formData.get("returnTo");
  const back = typeof rawReturn === "string" && EMAIL_RETURN.has(rawReturn) ? rawReturn : PAGE;
  const viewer = await getViewer();
  if (viewer.kind !== "member") redirect(LOGIN);

  const newEmail = normalizeEmail(formData.get("newEmail"));
  if (!newEmail) redirect(`${back}?notice=invalid_email`);
  const current = formData.get("currentPassword");
  if (typeof current !== "string" || current.length === 0) redirect(`${back}?notice=current_required`);

  const supabase = await createSupabaseServerClient();
  const origin = resolveSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL, (await headers()).get("origin"));
  if (!supabase || !origin) redirect(`${back}?notice=email_change_failed`);
  const { data: auth } = await supabase.auth.getUser();
  const email = auth.user?.id === viewer.userId ? auth.user.email?.toLowerCase() : null;
  if (!email) redirect(`${back}?notice=email_change_failed`);
  if (newEmail === email) redirect(`${back}?notice=same_email`);

  const check = await verifyCurrentPassword(email, current, viewer.userId);
  if (check === "wrong") redirect(`${back}?notice=current_wrong`);
  if (check === "rate_limited") redirect(`${back}?notice=rate_limited`);
  if (check !== "ok") redirect(`${back}?notice=email_change_failed`);

  const callback = new URL("/auth/callback", origin);
  callback.searchParams.set("type", "email_change");
  callback.searchParams.set("next", back);
  const { error } = await supabase.auth.updateUser({ email: newEmail }, { emailRedirectTo: callback.toString() });
  if (error) {
    const code = (error as { code?: string; status?: number }).code;
    if (code === "over_email_send_rate_limit" || (error as { status?: number }).status === 429) redirect(`${back}?notice=rate_limited`);
    redirect(`${back}?notice=email_change_failed`); // 이미 쓰는 주소도 같은 안내(가입 여부를 드러내지 않음)
  }
  redirect(`${back}?notice=email_change_sent`);
}
