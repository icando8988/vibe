import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/publish-hub/cron-auth";
import { sendPendingNotifications } from "@/server/notifications/sender-service";

// F05 운영 알림 발송 예약 실행(BE-NOTIFICATION-SENDER). CRON_SECRET Bearer만. 한 번에 최대 10개, 요청당 10초, 실행 예산 120초(넘으면 남은 알림은 다음 실행으로) — maxDuration 300초·점유 5분보다 넉넉히.
// 발송 스위치(NOTIFICATION_SENDING=on + TRANSACTIONS_ENABLED=on)가 꺼져 있으면 DB도 부르지 않고 disabled.
// 돌려주는 것은 개수만(주소·제목·오류 본문 없음).
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;

async function handle(request: NextRequest) {
  if (!isCronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const r = await sendPendingNotifications();
    return NextResponse.json(r, { status: r.status === "error" ? 500 : 200 });
  } catch {
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
