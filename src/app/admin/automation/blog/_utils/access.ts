import "server-only";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireDistributionActor } from "@/server/distribution/actor";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type SessionUser = { id: string; email?: string | null };
type BlogAccess =
  | { allowed: true; user: SessionUser }
  | { allowed: false; error: string; status: number };

/** Blog Kit routes use the same approved-admin gate as the distribution console. */
export async function checkProgramAccessApi(): Promise<BlogAccess> {
  const actor = await requireDistributionActor();
  if (!actor.ok) {
    const denied = actor.reason === "unauthenticated" || actor.reason === "auth_not_configured";
    return { allowed: false, error: denied ? "로그인이 필요합니다." : "승인된 관리자만 사용할 수 있습니다.", status: denied ? 401 : 403 };
  }

  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!data.user || data.user.id !== actor.actorId) {
    return { allowed: false, error: "로그인 상태를 확인할 수 없습니다.", status: 401 };
  }
  return { allowed: true, user: { id: data.user.id, email: data.user.email } };
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const access = await checkProgramAccessApi();
  return access.allowed ? access.user : null;
}

export async function requireProgramAccess(): Promise<SessionUser> {
  const access = await checkProgramAccessApi();
  if (access.allowed) return access.user;
  const currentPath = (await headers()).get("x-pathname") ?? "/admin/automation/blog";
  if (access.status === 401) redirect(`/login?returnTo=${encodeURIComponent(currentPath)}`);
  redirect("/admin");
}
