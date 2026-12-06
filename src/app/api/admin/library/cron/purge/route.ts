import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { purgeExpiredLibraryItems } from "@/server/library/service";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;

/** 자료실 매일 정리: 휴지통 30일 지난 것 + 올리기 24시간 안에 안 끝난 것 영구 삭제. Vercel Cron이 Authorization: Bearer CRON_SECRET로 부른다. */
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
    const r = await purgeExpiredLibraryItems();
    if (!r.ok) return NextResponse.json({ ok: false, code: r.code }, { status: r.code === "not_ready" || r.code === "not_installed" ? 200 : 500 });
    return NextResponse.json(r);
  } catch {
    return NextResponse.json({ ok: false, error: "자료실 정리에 실패했습니다." }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
