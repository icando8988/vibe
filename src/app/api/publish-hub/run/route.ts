import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized, summarizeRun } from "@/server/publish-hub/cron-auth";
import { runPublishHubBatch } from "@/server/publish-hub/worker-service";

// 발행 허브 예약 실행(H3). CRON_SECRET Bearer만. 줄마다 따로, 한 번에 최대 5줄·240초 안(쓰레드 마지막 게시 120초 + 기록 여유).
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;

async function handle(request: NextRequest) {
  if (!isCronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const outcomes = await runPublishHubBatch({ budgetMs: 240_000, max: 5 });
    return NextResponse.json(summarizeRun(outcomes));
  } catch {
    return NextResponse.json({ error: "발행 허브 예약 실행을 처리하지 못했습니다." }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
