/** Strava 허락 뒤 돌아오는 곳. state 쿠키를 늘 지우고, 결과 코드만 붙여 훈련 관리자 화면으로 보낸다. */
import { readStateCookie, stravaResultResponse } from "@/server/strava/http";
import { finishStravaConnect } from "@/server/strava/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const result = await finishStravaConnect({
      code: q.get("code"),
      state: q.get("state"),
      scope: q.get("scope"),
      error: q.get("error"),
      cookie: readStateCookie(request.headers.get("cookie")),
    });
    return stravaResultResponse(result, { clearCookie: true });
  } catch {
    return stravaResultResponse("unexpected", { clearCookie: true });
  }
}
