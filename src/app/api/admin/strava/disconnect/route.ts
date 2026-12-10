/** Strava 연결 끊기(POST, 사유 필요). 로컬 토큰·기록을 먼저 지우고 Strava 쪽 허락을 철회한다. */
import { sameOrigin, stravaResultResponse } from "@/server/strava/http";
import { disconnectStrava, stravaSiteOrigin } from "@/server/strava/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!sameOrigin(request.headers.get("origin"), stravaSiteOrigin())) return stravaResultResponse("invalid_request");
    let reason: FormDataEntryValue | null = null;
    try {
      reason = (await request.formData()).get("reason");
    } catch {
      return stravaResultResponse("invalid_request");
    }
    const r = await disconnectStrava(reason);
    if (r.status === "ok") return stravaResultResponse("disconnected");
    return stravaResultResponse(r.status === "invalid" ? "disconnect_invalid" : r.status);
  } catch {
    return stravaResultResponse("unexpected");
  }
}
