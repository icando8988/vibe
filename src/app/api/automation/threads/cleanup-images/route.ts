import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { cleanupPostImages } from "@/kits/threads/lib/postImageCleanup";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;
function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("authorization") ?? "";
  const expected = secret ? `Bearer ${secret}` : "";
  const a = Buffer.from(provided); const b = Buffer.from(expected);
  return Boolean(secret && a.length === b.length && timingSafeEqual(a, b));
}
async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try { return NextResponse.json({ ok: true, ...(await cleanupPostImages(createAdminClient() as unknown as SupabaseClient)) }); }
  catch { return NextResponse.json({ ok: false, error: "이미지 정리에 실패했습니다." }, { status: 500 }); }
}
export const GET = handle;
export const POST = handle;
