/**
 * 키트 화면의 「자료실에서 고르기」(묶음 B, 주인님 결정 2026-12-07).
 * GET  ?target=insta&q=&page= → 본인 자료실 그림 목록(미리보기 서명 주소, 키트로 가져갈 수 있는지 표시)
 * GET  ?target=doc&q=&page=     → 본인 자료실 문서 목록(묶음 C: 카드뉴스 문구 글감, txt·md만 쓸 수 있음 표시)
 * POST { id, target }          → 키트 공개 보관함으로 복사한 공개 주소
 * 관리자 확인·본인 자료 확인은 자료실 core가 한다(다른 계정 자료는 "없음").
 */
import { NextResponse } from "next/server";
import { LIBRARY_ERROR_TEXT, docUsable, isKitTarget, kitUsable } from "@/server/library/core";
import { copyLibraryItemToKit, listLibraryItems } from "@/server/library/service";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

const STATUS: Partial<Record<string, number>> = { denied: 403, not_ready: 503, not_installed: 503, invalid_input: 400, not_found: 404, kit_unsupported: 400 };

export async function GET(request: Request) {
  const u = new URL(request.url);
  const target = u.searchParams.get("target");
  const doc = target === "doc";
  const page = Number(u.searchParams.get("page") ?? "1");
  const r = await listLibraryItems({ tab: "all", format: doc ? "document" : "image", q: u.searchParams.get("q") ?? undefined, page: Number.isFinite(page) ? page : 1 });
  // 권한(403)을 먼저 알리고 그다음 대상 형식(400) — Tester 관찰 2026-12-07
  if (!r.ok) return NextResponse.json({ error: LIBRARY_ERROR_TEXT[r.code] }, { status: STATUS[r.code] ?? 500 });
  if (!doc && !isKitTarget(target)) return NextResponse.json({ error: LIBRARY_ERROR_TEXT.invalid_input }, { status: 400 });
  return NextResponse.json({
    items: r.items.map((i) => ({ id: i.id, title: i.title, ext: i.ext, thumbUrl: i.thumbUrl, usable: doc ? docUsable(i) : kitUsable(i) })),
    total: r.total,
    page: r.page,
    pageSize: r.pageSize,
  });
}

export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    const j = await request.json();
    if (j && typeof j === "object") body = j as Record<string, unknown>;
  } catch {
    // 본문이 없거나 JSON이 아니어도 바로 400을 주지 않는다 — 서비스가 권한(403)을 먼저 보고 그다음 invalid_input(400)
  }
  const r = await copyLibraryItemToKit({ id: body.id, target: body.target });
  if (!r.ok) return NextResponse.json({ error: LIBRARY_ERROR_TEXT[r.code] }, { status: STATUS[r.code] ?? 500 });
  return NextResponse.json({ url: r.url });
}
