import { NextRequest, NextResponse, after } from "next/server";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { dispatchMemberScheduledPosts } from "@/kits/threads/lib/posts/dispatch";
import { memberIdForToken, skipPausedMember, stopMemberSchedulerIfIdle } from "@/kits/threads/lib/posts/memberScheduler";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;
async function handle(request: NextRequest) {
  const service = createAdminClient() as unknown as SupabaseClient;
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const userId = token ? await memberIdForToken(service, token) : null;
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (await skipPausedMember(service, userId)) return NextResponse.json({ accepted: true, paused: true });
  after(async () => {
    try { await dispatchMemberScheduledPosts(userId); await stopMemberSchedulerIfIdle(service, userId); }
    catch (error) { console.error("[threads-kit-dispatch-member]", error instanceof Error ? error.message : "dispatch_failed"); }
  });
  return NextResponse.json({ accepted: true });
}
export const GET = handle;
export const POST = handle;
