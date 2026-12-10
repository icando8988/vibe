/** Strava 연결 시작(POST 전용). 같은 사이트 Origin + 승인 관리자 + 키 준비일 때만 Strava 허락 화면으로 보낸다. */
import { sameOrigin, stravaAuthorizeResponse, stravaResultResponse } from "@/server/strava/http";
import { startStravaConnect, stravaSiteOrigin } from "@/server/strava/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!sameOrigin(request.headers.get("origin"), stravaSiteOrigin())) return stravaResultResponse("invalid_request");
    const out = await startStravaConnect();
    if (out.kind === "result") return stravaResultResponse(out.result);
    return stravaAuthorizeResponse(out.url, out.cookieValue);
  } catch {
    return stravaResultResponse("unexpected");
  }
}
