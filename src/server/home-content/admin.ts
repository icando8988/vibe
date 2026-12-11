/**
 * 홈 콘텐츠 관리자 기능 — 실제 연결(server-only).
 * - 관리자 확인: getViewer()로 로그인 + 승인(approved) + admin 역할(훈련 기록 관리자와 같은 규칙).
 *   DB 함수도 첫 줄에서 private.is_distribution_admin()으로 다시 확인한다.
 * - client: createSupabaseServerClient()(공개 키 + 로그인 쿠키). service_role client는 쓰지 않는다.
 */
import "server-only";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadHomeContentAdmin, type HomeContentAdminCheck, type HomeContentAdminDeps, type HomeContentAdminResult } from "./admin-core";

async function resolveApprovedAdmin(): Promise<HomeContentAdminCheck> {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") return { ok: false, reason: viewer.reason === "auth_not_configured" ? "not_ready" : "denied" };
  return viewer.approval === "approved" && viewer.roles.includes("admin") ? { ok: true } : { ok: false, reason: "denied" };
}

export const homeContentAdminDeps: HomeContentAdminDeps = {
  resolveAdmin: resolveApprovedAdmin,
  getClient: createSupabaseServerClient,
};

/** 관리자 화면(Server Component)용 읽기. */
export async function getHomeContentAdmin(): Promise<HomeContentAdminResult> {
  return loadHomeContentAdmin(homeContentAdminDeps);
}
