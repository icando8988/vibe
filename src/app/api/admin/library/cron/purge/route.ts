import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { purgeExpiredLibraryItems } from "@/server/library/service";
import { cleanupHubImages } from "@/server/publish-hub/images-service";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;

/**
 * 매일 정리(Vercel Cron, Authorization: Bearer CRON_SECRET). 새 cron을 늘리지 않고 이 안에 단계로 붙인다.
 * 1 자료실: 휴지통 30일 지난 것 + 올리기 24시간 안에 안 끝난 것 영구 삭제
 * 2 허브 사진: 어디에서도 안 쓰고 7일 지난 사진(기본은 세기만, 지우기는 관리자 설정으로 켰을 때만)
 * 한 단계가 실패해도 다음 단계는 돈다. 시간 예산(250초)이 지나면 남은 단계는 다음 날로.
 */
const BUDGET_MS = 250_000;

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("authorization") ?? "";
  const expected = secret ? `Bearer ${secret}` : "";
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return Boolean(secret && a.length === b.length && timingSafeEqual(a, b));
}

type Step = { ok: boolean; status: "done" | "skipped" | "failed"; result?: unknown };
const NOT_READY = new Set(["not_ready", "not_installed", "not_configured"]);

async function step(deadlineAt: number, work: () => Promise<{ ok: boolean; code?: string } & Record<string, unknown>>): Promise<Step> {
  if (Date.now() >= deadlineAt) return { ok: true, status: "skipped", result: { reason: "time" } };
  try {
    const r = await work();
    if (r.ok) return { ok: true, status: "done", result: r };
    // 아직 준비 전(migration·설정 없음)은 실패가 아니라 건너뜀.
    return NOT_READY.has(String(r.code)) ? { ok: true, status: "skipped", result: { code: r.code } } : { ok: false, status: "failed", result: { code: r.code } };
  } catch {
    return { ok: false, status: "failed" };
  }
}

async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const deadlineAt = Date.now() + BUDGET_MS;
  const library = await step(deadlineAt, () => purgeExpiredLibraryItems() as Promise<{ ok: boolean; code?: string } & Record<string, unknown>>);
  const hubImages = await step(deadlineAt, () => cleanupHubImages({ deadlineAt }) as Promise<{ ok: boolean; code?: string } & Record<string, unknown>>);
  const ok = library.ok && hubImages.ok;
  return NextResponse.json({ ok, steps: { library, hubImages } }, { status: ok ? 200 : 500 });
}

export const GET = handle;
export const POST = handle;
