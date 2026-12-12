import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { getGoogleApp, authorizeUrl, OAUTH_COOKIE, GOOGLE_OAUTH_BASE, CONNECT_PAGE, SITE_ORIGIN } from "@/kits/wp/lib/googleConnect";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

// 「구글 연결」 → 회원 본인 구글 앱의 동의 화면으로. 상태값은 무작위 값을 보안 쿠키와 함께 보내 콜백에서 대조한다(키트 원본 그대로).
export async function GET(req: Request) {
  // 콜백은 대표 주소(NEXT_PUBLIC_SITE_URL)로 돌아온다. 별칭 주소(vercel.app 등)에서 쿠키를 만들면 콜백에서 못 읽으므로,
  // 쿠키를 만들기 전에 같은 경로의 대표 주소로 먼저 옮긴다(Codex-test 12-12 재현 보완).
  const here = new URL(req.url);
  if (SITE_ORIGIN) {
    const site = new URL(SITE_ORIGIN);
    if (here.host !== site.host || here.protocol !== site.protocol) return NextResponse.redirect(new URL(here.pathname + here.search, site));
  }
  const back = new URL(CONNECT_PAGE, req.url);
  const access = await checkProgramAccessApi();
  if (!access.allowed) {
    back.searchParams.set("google_error", "no_access");
    return NextResponse.redirect(back);
  }
  const app = await getGoogleApp(access.user.id);
  if (!app) {
    back.searchParams.set("google_error", "no_app");
    return NextResponse.redirect(back);
  }
  const state = randomBytes(24).toString("hex");
  const res = NextResponse.redirect(authorizeUrl(app.clientId, state));
  res.cookies.set(OAUTH_COOKIE, `${state}.${access.user.id}`, { httpOnly: true, secure: true, sameSite: "lax", path: GOOGLE_OAUTH_BASE, maxAge: 600 });
  return res;
}
