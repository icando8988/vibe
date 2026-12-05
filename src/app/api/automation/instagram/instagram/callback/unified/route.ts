import { resolveApiKey } from "@/server/kit-instagram/lib/apiKeys";
import { NextRequest, NextResponse } from "next/server";
import { SITE_ORIGIN, UNIFIED_REDIRECT_NEW } from "@/server/kit-instagram/lib/oauthRedirect";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { checkProgramAccessApi } from "@/server/kit-instagram/lib/access";
import { exchangeUnifiedCode, findUnifiedInstagramAccounts } from "@/server/kit-instagram/lib/instagram/client";
import { PENDING_INSTAGRAM_CONNECTION_COOKIE, sealPendingConnection, type PendingInstagramConnection } from "@/server/kit-instagram/lib/instagram/pendingConnection";
import { TOKEN_STORE_NOT_READY } from "@/server/kit-instagram/lib/instagram/accountStore";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

// 통합 로그인(Meta "API setup with Unified login", 2026-12-05) 콜백. Facebook 로그인 콜백(../route.ts)과 같은 순서로 확인한다:
// state = 요청한 회원 id, 프로그램 이용 권한, 회원 Meta 앱 키(facebook_app_* → 없으면 meta_app_*, 인증 요청과 같은 쌍).
// 다른 점: 60일 토큰 교환 없음(시스템 사용자 토큰), 인스타 계정은 /me/assigned_instagram_accounts로 찾음(페이지 불필요).
// 토큰은 브라우저로 보내지 않고, 봉투로 감싼 짧은 httpOnly 쿠키에 담아 선택 화면(accounts/select)으로만 넘긴다 — 저장은 확정 선택 뒤.
export async function GET(request: NextRequest) {
  const siteUrl = SITE_ORIGIN;
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const oauthError = request.nextUrl.searchParams.get("error");

  if (oauthError || !code || !state) {
    return NextResponse.redirect(`${siteUrl}/admin/automation/instagram/settings?error=connect_failed`);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.id !== state) {
    return NextResponse.redirect(`${siteUrl}/login`);
  }

  const access = await checkProgramAccessApi();
  if (!access.allowed) {
    return NextResponse.redirect(`${siteUrl}/admin/automation/instagram/settings?error=no_access`);
  }

  try {
    const [fbId, fbSecret, metaId, metaSecret] = await Promise.all([
      resolveApiKey(supabase, user.id, "facebook_app_id"),
      resolveApiKey(supabase, user.id, "facebook_app_secret"),
      resolveApiKey(supabase, user.id, "meta_app_id"),
      resolveApiKey(supabase, user.id, "meta_app_secret"),
    ]);
    const [appId, appSecret] = fbId ? [fbId, fbSecret] : [metaId, metaSecret];
    if (!appId || !appSecret) {
      return NextResponse.redirect(`${siteUrl}/admin/automation/instagram/settings?error=connect_failed`);
    }
    const token = await exchangeUnifiedCode(code, appId, appSecret, UNIFIED_REDIRECT_NEW);
    const candidates = await findUnifiedInstagramAccounts(token.accessToken);

    const pending: PendingInstagramConnection = {
      accessToken: token.accessToken,
      expiresInSeconds: token.expiresInSeconds,
      candidates,
      authMethod: "unified_login",
    };
    const sealedPending = sealPendingConnection(user.id, pending);
    if (!sealedPending) {
      return NextResponse.redirect(`${siteUrl}/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent(TOKEN_STORE_NOT_READY)}`);
    }
    const response = NextResponse.redirect(`${siteUrl}/admin/automation/instagram/accounts/select`);
    response.cookies.set(PENDING_INSTAGRAM_CONNECTION_COOKIE, sealedPending, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    });
    return response;
  } catch (err) {
    // 우리 코드가 던지는 Error는 사람이 읽을 설명(토큰 없음). Meta 오류 문구도 토큰을 담지 않는다.
    const message = err instanceof Error ? err.message : "알 수 없는 오류가 발생했습니다.";
    console.error("[instagram/callback/unified] 계정 연결 실패:", message);
    return NextResponse.redirect(`${siteUrl}/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent(message)}`);
  }
}
