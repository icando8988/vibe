"use server";

import { redirect } from "next/navigation";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { validatePassword } from "@/lib/auth/email-login";
import { getViewer } from "@/lib/auth/viewer";
import { verifyCurrentPassword } from "@/server/admin-profile/verify-password";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function saveAdminDisplayName(formData: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== "member" || !decideDistributionAccess(viewer).allowed) {
    redirect("/admin/profile");
  }

  const rawName = formData.get("displayName");
  const displayName = typeof rawName === "string" ? rawName.trim() : null;
  if (displayName === null || displayName.length > 80 || [...displayName].length > 40 || /[\u0000-\u001f\u007f]/u.test(displayName)) {
    redirect("/admin/profile?notice=invalid_name");
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/admin/profile?notice=save_failed");

  const { data, error } = await supabase.from("profiles")
    .update({ display_name: displayName || null })
    .eq("id", viewer.userId)
    .select("id")
    .maybeSingle();

  redirect(error || data?.id !== viewer.userId ? "/admin/profile?notice=save_failed" : "/admin/profile?notice=saved");
}

/**
 * 관리자 본인 비밀번호 변경(주인님 12-03 "개인정보 수정 페이지 … 비밀번호 등을 바꿀 수 있게").
 * 순서: 승인 관리자 확인 → 새 비밀번호 검사 → 현재 비밀번호를 쿠키 없는 일회용 클라이언트로 다시 확인
 *       (확인된 사용자 id가 원래 승인 관리자와 같을 때만 통과) → 원래 세션 client로 updateUser.
 * 확인 실패·사용자 불일치에서는 원래 로그인 쿠키가 바뀌지 않는다(Tester msg_1094343942ae 보완).
 * 폼의 이메일·사용자 값은 쓰지 않는다. 이메일은 서버가 읽은 로그인 계정 값만 쓴다. 비밀번호는 로그·주소에 넣지 않는다.
 */
export async function changeAdminPassword(formData: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== "member" || !decideDistributionAccess(viewer).allowed) {
    redirect("/admin/profile");
  }

  const current = formData.get("currentPassword");
  const password = validatePassword(formData.get("newPassword"));
  if (typeof current !== "string" || current.length === 0) redirect("/admin/profile?notice=current_required");
  if (!password) redirect("/admin/profile?notice=invalid_password");
  if (formData.get("newPasswordConfirm") !== password) redirect("/admin/profile?notice=password_mismatch");
  if (password === current) redirect("/admin/profile?notice=invalid_password");

  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/admin/profile?notice=password_failed");

  const { data: auth } = await supabase.auth.getUser();
  const email = auth.user?.id === viewer.userId ? auth.user.email : null;
  if (!email) redirect("/admin/profile?notice=password_failed");

  const check = await verifyCurrentPassword(email, current, viewer.userId);
  if (check === "wrong") redirect("/admin/profile?notice=current_wrong");
  if (check === "rate_limited") redirect("/admin/profile?notice=rate_limited");
  if (check !== "ok") redirect("/admin/profile?notice=password_failed");

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "weak_password" || error.code === "same_password") redirect("/admin/profile?notice=invalid_password");
    redirect("/admin/profile?notice=password_failed");
  }
  redirect("/admin/profile?notice=password_saved");
}
