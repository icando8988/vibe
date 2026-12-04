/**
 * HOME-08 훈련 기록 관리자 기능 — 실제 연결(server-only, B2).
 * - 관리자 확인: getViewer()(Supabase Auth 서버 검증 + RLS 하의 본인 프로필·역할)로 로그인 + 승인(approved) + admin 역할.
 *   decideAccess(viewer, "admin")는 승인 상태를 보지 않으므로 쓰지 않는다. DB 함수도 첫 줄에서 private.is_distribution_admin()으로 다시 확인한다.
 * - client: createSupabaseServerClient()(공개 키 + 로그인 쿠키). service_role client는 쓰지 않는다(DB도 service_role 실행 권한을 주지 않음).
 */
import "server-only";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadTrainingAdminOverview, type AdminCheck, type TrainingAdminDeps, type TrainingOverviewResult } from "./admin-core";

async function resolveApprovedAdmin(): Promise<AdminCheck> {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") return { ok: false, reason: viewer.reason === "auth_not_configured" ? "not_ready" : "denied" };
  return viewer.approval === "approved" && viewer.roles.includes("admin") ? { ok: true } : { ok: false, reason: "denied" };
}

export const trainingAdminDeps: TrainingAdminDeps = {
  resolveAdmin: resolveApprovedAdmin,
  getClient: createSupabaseServerClient,
};

/** 관리자 화면(Server Component)용 읽기. */
export async function getTrainingAdminOverview(): Promise<TrainingOverviewResult> {
  return loadTrainingAdminOverview(trainingAdminDeps);
}
