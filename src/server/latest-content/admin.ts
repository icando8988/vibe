/**
 * 최신콘텐츠 노출 관리 — 실제 연결(server-only).
 * - 관리자 확인: getViewer()로 로그인 + 승인(approved) + admin 역할(홈 편집과 같은 규칙).
 *   DB 함수도 첫 줄에서 private.is_distribution_admin()으로 다시 확인한다.
 * - client: createSupabaseServerClient()(공개 키 + 로그인 쿠키). service_role client는 쓰지 않는다.
 */
import "server-only";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { LatestContentAdminOptions, LatestContentAdminResult } from "./admin-core";
import { loadLatestContentAdmin, type LatestContentAdminCheck, type LatestContentAdminDeps } from "./admin-run";

async function resolveApprovedAdmin(): Promise<LatestContentAdminCheck> {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") return { ok: false, reason: viewer.reason === "auth_not_configured" ? "not_ready" : "denied" };
  return viewer.approval === "approved" && viewer.roles.includes("admin") ? { ok: true } : { ok: false, reason: "denied" };
}

export const latestContentAdminDeps: LatestContentAdminDeps = {
  resolveAdmin: resolveApprovedAdmin,
  getClient: createSupabaseServerClient,
};

/** 관리자 화면(Server Component)용 읽기. opts = 화면 주소 값({ channel, hiddenPage }), 틀린 값은 첫 응답. */
export async function getLatestContentAdmin(opts?: LatestContentAdminOptions): Promise<LatestContentAdminResult> {
  return loadLatestContentAdmin(latestContentAdminDeps, opts);
}
