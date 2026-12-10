import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { purgeStravaDaily } from "@/server/strava/service";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

/** Strava 매일 정리: 받은 지 7일 지난 기록·대기열 지우기 + 남은 대기열 처리. Vercel Cron이 Authorization: Bearer CRON_SECRET로 부른다. */
function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("authorization") ?? "";
  const expected = secret ? `Bearer ${secret}` : "";
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return Boolean(secret && a.length === b.length && timingSafeEqual(a, b));
}

async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const r = await purgeStravaDaily();
    return NextResponse.json(r, { status: r.ok ? 200 : 500 });
  } catch {
    return NextResponse.json({ ok: false, error: "Strava 정리에 실패했습니다." }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
