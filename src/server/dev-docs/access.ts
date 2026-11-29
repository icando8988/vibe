/**
 * 개발 문서 관리 서버 접근 — 현재 요청의 viewer·원본 저장소·프로젝트를 정한다(서버 전용).
 * 운영: Supabase Auth viewer(getViewer) + SupabaseStore(사용자 세션, RLS).
 * 로컬 시험 모드: NODE_ENV=development 이고 DEV_DOCS_LOCAL=1 일 때만 시험용 viewer와 로컬 파일 저장소를 쓴다.
 *   DEV_DOCS_LOCAL_VIEWER = admin(기본) | member | anonymous | other-admin(다른 프로젝트 관리자) | unapproved-admin(승인 전 관리자)
 *   시험용 viewer는 unapproved-admin을 빼면 모두 승인됨(approved)이다.
 *   생산 빌드에서는 NODE_ENV가 production으로 고정되어 이 경로가 열리지 않는다.
 */
import "server-only";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { resolveAccess, type AccessResolution, type AccessViewer } from "./access-core";
import { FileStore } from "./file-store";
import { DevDocsError, type Project } from "./model";
import type { DevDocsStore } from "./store";
import { SupabaseStore } from "./supabase-store";

export const LOCAL_ADMIN_ID = "local-admin";

export function isLocalMode(): boolean {
  return process.env.NODE_ENV === "development" && process.env.DEV_DOCS_LOCAL === "1";
}

function localViewer(): AccessViewer {
  switch (process.env.DEV_DOCS_LOCAL_VIEWER) {
    case "anonymous":
      return { kind: "anonymous", reason: "not_signed_in" };
    case "member":
      return { kind: "member", userId: "local-member", approval: "approved", roles: ["member"] };
    case "other-admin":
      return { kind: "member", userId: "local-other-admin", approval: "approved", roles: ["member", "admin"] };
    case "unapproved-admin":
      return { kind: "member", userId: LOCAL_ADMIN_ID, approval: "pending", roles: ["member", "admin"] };
    default:
      return { kind: "member", userId: LOCAL_ADMIN_ID, approval: "approved", roles: ["member", "admin"] };
  }
}

export type DevDocsAccess = AccessResolution & { store: DevDocsStore | null; local: boolean };

export async function getDevDocsAccess(requestedProject?: string | null): Promise<DevDocsAccess> {
  let viewer: AccessViewer;
  let store: DevDocsStore | null = null;
  const local = isLocalMode();
  if (local) {
    viewer = localViewer();
    store = new FileStore();
  } else {
    const v = await getViewer();
    // 승인 상태도 함께 넘긴다(D1). getViewer는 조회 실패·알 수 없는 값을 pending으로 둔다.
    viewer = v.kind === "anonymous" ? v : { kind: "member", userId: v.userId, approval: v.approval, roles: v.roles };
    const client = await createSupabaseServerClient();
    if (client) store = new SupabaseStore(client);
  }
  // 거부 판정은 원본을 읽기 전에 한다(비인가 요청이 원본을 건드리지 않게).
  const pre = resolveAccess(viewer, { ok: true, list: [] });
  if (pre.kind === "denied") return { ...pre, store: null, local };
  let projects: { ok: true; list: Project[] } | { ok: false; message: string };
  if (!store) projects = { ok: false, message: "작업 원본(DB) 연결이 설정되지 않았습니다." };
  else {
    try {
      projects = { ok: true, list: await store.listProjects() };
    } catch (e) {
      projects = { ok: false, message: e instanceof DevDocsError ? e.message : "작업 원본을 불러오지 못했습니다." };
    }
  }
  const res = resolveAccess(viewer, projects, requestedProject);
  return { ...res, store: res.kind === "ok" ? store : null, local };
}
