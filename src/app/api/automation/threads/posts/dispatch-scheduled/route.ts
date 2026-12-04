import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { dispatchAllScheduledPosts } from "@/kits/threads/lib/posts/dispatch";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;
function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = secret ? `Bearer ${secret}` : "";
  const a = Buffer.from(supplied); const b = Buffer.from(expected);
  return Boolean(secret && a.length === b.length && timingSafeEqual(a, b));
}
async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const results = await dispatchAllScheduledPosts();
    return NextResponse.json({ processed: results.length, succeeded: results.filter((r) => r.success).length, failed: results.filter((r) => !r.success).length });
  } catch {
    return NextResponse.json({ error: "Threads 예약 게시를 처리하지 못했습니다." }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
