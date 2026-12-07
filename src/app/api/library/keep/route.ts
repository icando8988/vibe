/**
 * 키트 그림 「📚 자료실에 보관」(묶음 D, 주인님 결정 2026-12-07).
 * POST { url } → 내 키트 폴더의 그림(jpg·png·webp)을 서버가 자료실(비공개)에 복사, { id, title }.
 * 주소는 우리 키트 공개 보관함의 <본인 계정>/… 만 받는다(바깥 주소·남의 폴더는 invalid_input). 용량 상한은 DB가 판정.
 */
import { NextResponse } from "next/server";
import { LIBRARY_ERROR_TEXT } from "@/server/library/core";
import { keepKitImageInLibrary } from "@/server/library/service";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

const STATUS: Partial<Record<string, number>> = {
  denied: 403, not_ready: 503, not_installed: 503, invalid_input: 400, kit_unsupported: 400, too_large: 413, quota_exceeded: 413, upload_missing: 404, not_found: 404,
};

export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    const j = await request.json();
    if (j && typeof j === "object") body = j as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: LIBRARY_ERROR_TEXT.invalid_input }, { status: 400 });
  }
  const r = await keepKitImageInLibrary({ url: body.url });
  if (!r.ok) return NextResponse.json({ error: LIBRARY_ERROR_TEXT[r.code] }, { status: STATUS[r.code] ?? 500 });
  return NextResponse.json({ id: r.id, title: r.title });
}
