/** "지금 받기"(POST). 연결한 관리자 본인만, 15분에 한 번. */
import { sameOrigin, stravaResultResponse } from "@/server/strava/http";
import { stravaSiteOrigin, syncStravaNow } from "@/server/strava/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!sameOrigin(request.headers.get("origin"), stravaSiteOrigin())) return stravaResultResponse("invalid_request");
    return stravaResultResponse(await syncStravaNow());
  } catch {
    return stravaResultResponse("unexpected");
  }
}
