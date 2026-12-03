"use server";

import { redirect } from "next/navigation";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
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
