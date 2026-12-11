import "server-only";
import { notFound } from "next/navigation";
import { requireUser } from "./auth";

// 사이트 관리자만 쓴다(사이트 관리자 확인이 키트의 로그인 확인을 대신함).

/** 페이지·레이아웃·Server Action용: 관리자가 아니면 404. */
export async function requireProgramAccess() {
  try { return await requireUser(); } catch { notFound(); }
}

/** API 라우트용: redirect 대신 결과 객체(JSON 오류 응답에 씀). */
export async function checkProgramAccessApi(): Promise<
  | { allowed: true; user: { id: string; email?: string | null } }
  | { allowed: false; error: string; status: number }
> {
  try { return { allowed: true, user: await requireUser() }; }
  catch { return { allowed: false, error: "관리자 권한이 필요합니다.", status: 403 }; }
}
