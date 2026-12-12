import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { completeGoogleConnect, OAUTH_COOKIE, SITE_ORIGIN, GOOGLE_OAUTH_BASE, CONNECT_PAGE } from "@/kits/wp/lib/googleConnect";
import { PublishError } from "@/kits/wp/lib/publish/types";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// 구글 동의 뒤 돌아오는 곳. 토큰은 서버에서만 다루고 브라우저로 보내지 않는다(키트 원본 그대로, 저장만 계정별 연결 표).
export async function GET(req: NextRequest) {
  const done = (q: Record<string, string>) => {
    const u = new URL(CONNECT_PAGE, SITE_ORIGIN || req.nextUrl.origin);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    const res = NextResponse.redirect(u);
    res.cookies.set(OAUTH_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: GOOGLE_OAUTH_BASE, maxAge: 0 });
    return res;
  };
  const sp = req.nextUrl.searchParams;
  if (sp.get("error")) return done({ google_error: sp.get("error") === "access_denied" ? "denied" : "google" });
  const code = sp.get("code"), state = sp.get("state");
  const cookie = req.cookies.get(OAUTH_COOKIE)?.value ?? "";
  const [cookieState, cookieUser] = cookie.split(".");
  if (!code || !state || !cookieState || !same(state, cookieState)) return done({ google_error: "state" });

  const access = await checkProgramAccessApi();
  if (!access.allowed) return done({ google_error: "no_access" });
  if (access.user.id !== cookieUser) return done({ google_error: "state" });

  try {
    await completeGoogleConnect(access.user.id, code);
    return done({ google: "connected" });
  } catch (e) {
    const c = e instanceof PublishError ? e.code : "server";
    return done({ google_error: c === "forbidden" ? "scope" : c === "bad_request" ? "app" : "token" });
  }
}
