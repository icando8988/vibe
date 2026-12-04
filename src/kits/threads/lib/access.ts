import "server-only";
import { notFound } from "next/navigation";
import { requireUser } from "./auth";

export async function requireProgramAccess() {
  try { return await requireUser(); } catch { notFound(); }
}

export async function logProgramUsage() { await requireProgramAccess(); }

export async function checkProgramAccessApi() {
  try { return { allowed: true as const, user: await requireUser() }; }
  catch { return { allowed: false as const, error: "관리자 권한이 필요합니다.", status: 403 as const }; }
}
