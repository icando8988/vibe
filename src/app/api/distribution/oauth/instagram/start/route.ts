/**
 * Instagram 연결 시작(POST 전용 — GET은 405). BE-INSTAGRAM-OAUTH-043 — handoff/workspace/docs/contracts/INSTAGRAM_OAUTH_CONTRACT.md §1
 * 세션 actor + D1 + 서버 설정 준비 + 같은 사이트 Origin일 때만 state를 등록하고 Instagram 인증 창으로 보낸다.
 * 재연결이면 폼의 connectionId·expectedVersion(화면에 렌더된 값)을 함께 묶는다. 설정 미준비면 state·공급자 호출 없이 not_ready.
 */
import { startInstagramConnect } from "@/server/distribution/instagram/oauth/flow";
import { authorizeResponse, resultResponse, sameSiteOrigin } from "@/server/distribution/instagram/oauth/http";
import { parseSiteOrigin } from "@/server/distribution/instagram/oauth/config";
import { getInstagramOAuthDeps } from "@/server/distribution/instagram/oauth/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const deps = getInstagramOAuthDeps();
    // 출처 검사는 사이트 주소(서버 환경값)만으로 먼저 한다. 등록 키 읽기(DB)는 관리자 확인 뒤 흐름 안에서만 일어난다.
    // 사이트 주소가 없거나 틀리면 흐름의 설정 판정이 not_ready로 끝낸다.
    const siteOrigin = parseSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL);
    if (siteOrigin && !sameSiteOrigin(request.headers.get("origin"), siteOrigin)) return resultResponse("invalid_request");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return resultResponse("invalid_request");
    }
    const out = await startInstagramConnect(deps, {
      connectionId: form.get("connectionId") ?? undefined,
      expectedVersion: form.get("expectedVersion") ?? undefined,
    });
    if (out.kind === "result") return resultResponse(out.result);
    return authorizeResponse(out.url, out.cookieValue, out.maxAgeSeconds);
  } catch {
    return resultResponse("unexpected");
  }
}
