/**
 * 개발 문서 관리 접근 판정(순수). 페이지·API·원문·요청 상세가 모두 이 판정을 거친다.
 * 승인된 관리자(D1: admin 역할 AND 승인 상태 approved, 배포 콘솔 decideDistributionAccess와 같은 기준) + 프로젝트 구성원이어야 하며,
 * 다른 프로젝트의 자료는 내보내지 않는다. DB(RLS·dev_docs_commit)도 private.is_distribution_admin()으로 같은 조건을 다시 검사한다.
 */
import type { Project } from "./model";

/** profiles.approval_status 값(src/lib/auth/viewer.ts ApprovalStatus와 같다). 외부 import 금지라 값으로 둔다. */
export type AccessApproval = "pending" | "active" | "approved" | "rejected" | "suspended";

export type AccessViewer =
  | { kind: "anonymous"; reason: "auth_not_configured" | "not_signed_in" }
  | { kind: "member"; userId: string; approval: AccessApproval; roles: readonly string[] };

export type DenyReason = "auth_not_configured" | "unauthenticated" | "forbidden" | "not_approved" | "not_member";

export type AccessResolution =
  | { kind: "denied"; reason: DenyReason }
  | { kind: "source_error"; message: string; actor: string }
  | { kind: "no_project"; actor: string }
  | { kind: "ok"; project: Project; projects: Project[]; actor: string };

export function resolveAccess(
  viewer: AccessViewer,
  projects: { ok: true; list: readonly Project[] } | { ok: false; message: string },
  requested?: string | null,
): AccessResolution {
  if (viewer.kind === "anonymous") {
    return { kind: "denied", reason: viewer.reason === "auth_not_configured" ? "auth_not_configured" : "unauthenticated" };
  }
  if (!viewer.roles.includes("admin")) return { kind: "denied", reason: "forbidden" };
  // 승인 전·반려·정지(알 수 없는 값 포함) 관리자는 원본을 읽기 전에 거절한다.
  if (viewer.approval !== "approved") return { kind: "denied", reason: "not_approved" };
  if (!projects.ok) return { kind: "source_error", message: projects.message, actor: viewer.userId };
  if (projects.list.length === 0) return { kind: "no_project", actor: viewer.userId };
  // RLS가 없는 원본(로컬 파일)에서도 구성원만 보이게 한 번 더 거른다.
  const mine = projects.list.filter((p) => p.memberIds.includes(viewer.userId));
  if (mine.length === 0) return { kind: "denied", reason: "not_member" };
  if (requested) {
    const p = mine.find((x) => x.id === requested);
    // 다른 프로젝트 ID를 넣어도 존재 여부를 알리지 않고 거절한다.
    if (!p) return { kind: "denied", reason: "not_member" };
    return { kind: "ok", project: p, projects: mine, actor: viewer.userId };
  }
  return { kind: "ok", project: mine[0]!, projects: mine, actor: viewer.userId };
}

export const DENY_MESSAGE: Record<DenyReason, string> = {
  auth_not_configured: "관리자 인증이 아직 연결되지 않았습니다. 이 화면은 관리자 확인 후에만 열립니다.",
  unauthenticated: "로그인한 관리자만 이용할 수 있습니다.",
  forbidden: "관리자 권한이 필요합니다.",
  not_approved: "관리자 승인 상태가 확인되지 않아 이용할 수 없습니다. 승인 후 다시 시도해 주세요.",
  not_member: "이 프로젝트의 개발 문서를 볼 권한이 없습니다.",
};
