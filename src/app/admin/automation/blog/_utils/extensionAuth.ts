import "server-only";
import crypto from "node:crypto";
import { createAdminClient } from "@/app/admin/automation/blog/_utils/supabase/admin";

export const EXTENSION_PROGRAM_SLUG = "ai-auto-blog";
export type ExtensionUser = { userId: string; email: string | null; name: string | null; isAdmin: boolean };

export function hashExtensionToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Extension tokens are issued only to approved admins and are rechecked on every request. */
export async function verifyExtensionToken(request: Request): Promise<ExtensionUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token.length > 256) return null;

  const supabase = createAdminClient();
  const { data: tokenRow } = await supabase
    .from("blog_personal_access_tokens")
    .select("id, user_id")
    .eq("token_hash", hashExtensionToken(token))
    .eq("program_slug", EXTENSION_PROGRAM_SLUG)
    .is("revoked_at", null)
    .maybeSingle();
  if (!tokenRow) return null;

  const [profileResult, rolesResult, authResult] = await Promise.all([
    supabase.from("profiles").select("id, display_name, approval_status").eq("id", tokenRow.user_id).maybeSingle(),
    supabase.from("role_assignments").select("role").eq("user_id", tokenRow.user_id),
    supabase.auth.admin.getUserById(tokenRow.user_id),
  ]);
  const isAdmin = profileResult.data?.approval_status === "approved"
    && (rolesResult.data ?? []).some((row) => row.role === "admin");
  if (profileResult.error || rolesResult.error || authResult.error || !isAdmin) return null;

  await supabase.from("blog_personal_access_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", tokenRow.id)
    .eq("user_id", tokenRow.user_id);

  return {
    userId: tokenRow.user_id,
    email: authResult.data.user.email ?? null,
    name: profileResult.data?.display_name ?? null,
    isAdmin: true,
  };
}
