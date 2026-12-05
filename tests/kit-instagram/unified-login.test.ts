import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 인스타 통합 로그인(Meta "API setup with Unified login") 지원 — Claude-IT12master msg_5824e70a3cbd, CC-BACKEND-01 2026-12-05.
 * 근거: 공식 문서 instagram-api-with-unified-login(get-started·authentication)·content-publishing. Meta 실호출 없음(가짜 fetch).
 */
vi.mock("server-only", () => ({}));

const SITE = "https://vibe-ten-nu.vercel.app";
const USER = "00000000-0000-4000-8000-0000000000a1";
const APP_ID = "123456789012345";
const CONFIG_ID = "987654321098765";

// ---- 공용 가짜 모듈(서버 액션·콜백이 부르는 것) ----
const keys: Record<string, string | null> = {};
const saved: { insta: unknown[]; shared: unknown[] } = { insta: [], shared: [] };
let cookieValue: string | undefined;
const setCookies: Array<{ name: string; value: string }> = [];

class RedirectSignal extends Error {
  constructor(public url: string) {
    super(`redirect:${url}`);
  }
}

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new RedirectSignal(url); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (cookieValue === undefined ? undefined : { value: cookieValue }),
    delete: () => { cookieValue = undefined; },
  }),
}));
vi.mock("@/server/kit-instagram/lib/access", () => ({
  requireProgramAccess: async () => ({ id: USER }),
  checkProgramAccessApi: async () => ({ allowed: true }),
}));
vi.mock("@/server/kit-instagram/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } }),
}));
vi.mock("@/server/kit-instagram/lib/apiKeys", async () => {
  const labels = await import("@/server/kit-instagram/lib/apiKeyLabels");
  const pair = await import("@/server/kit-instagram/lib/metaAppPair");
  return {
    PROVIDER_LABELS: labels.PROVIDER_LABELS,
    resolveApiKey: async (_s: unknown, _u: string, p: string) => keys[p] ?? null,
    // 실제 apiKeys.resolveMetaAppPair와 같은 판정(같은 칸 쌍 — metaAppPair.ts)
    resolveMetaAppPair: async () => {
      const source = pair.metaAppPairSource((p) => !!keys[p]);
      if (!source) return null;
      const k = pair.META_APP_PAIR_KEYS[source];
      return { appId: keys[k.id]!, appSecret: keys[k.secret]!, source };
    },
  };
});
vi.mock("@/server/kit-instagram/lib/instagram/accountStore", () => ({
  TOKEN_STORE_NOT_READY: "not-ready",
  saveInstaAccount: async (_u: string, row: unknown) => { saved.insta.push(row); return { error: null }; },
  deleteInstaAccount: async () => undefined,
}));
vi.mock("@/server/kit-instagram/lib/instagram/memberAccount", () => ({
  saveSharedInstagramAccount: async (input: unknown) => { saved.shared.push(input); },
  deleteSharedInstagramAccount: async () => undefined,
}));
// 봉투는 secretBox(서버 암호화 키)가 필요 — 여기서는 모양만 확인하도록 JSON 그대로 감싼다
vi.mock("@/server/kit-instagram/lib/secretBox", () => ({
  sealKitSecret: (_u: string, _p: string, plain: string) => `sealed:${plain}`,
  openKitSecret: (_u: string, _p: string, raw: string | undefined) => (raw?.startsWith("sealed:") ? raw.slice(7) : null),
}));

type FetchCall = string;
function mockFetch(responses: Array<{ status: number; body: unknown }>) {
  const calls: FetchCall[] = [];
  const queue = [...responses];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    calls.push(String(input));
    const next = queue.shift();
    if (!next) throw new Error("예상 밖 호출");
    return new Response(JSON.stringify(next.body), { status: next.status });
  });
  return { calls, spy };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  for (const k of Object.keys(keys)) delete keys[k];
  saved.insta.length = 0;
  saved.shared.length = 0;
  cookieValue = undefined;
  setCookies.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("1. 로그인 주소·콜백 주소", () => {
  it("scope 없이 config_id·state·response_type=code, 콜백은 /callback/unified 상수", async () => {
    const { getUnifiedAuthorizeUrl } = await import("@/server/kit-instagram/lib/instagram/client");
    const { UNIFIED_REDIRECT_NEW, UNIFIED_REDIRECT_FOR } = await import("@/server/kit-instagram/lib/oauthRedirect");
    expect(UNIFIED_REDIRECT_NEW).toBe(`${SITE}/api/automation/instagram/instagram/callback/unified`);
    expect(UNIFIED_REDIRECT_FOR("old")).toBe(UNIFIED_REDIRECT_NEW);
    const u = new URL(getUnifiedAuthorizeUrl(USER, APP_ID, CONFIG_ID, UNIFIED_REDIRECT_NEW));
    expect(`${u.origin}${u.pathname}`).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: APP_ID, config_id: CONFIG_ID, redirect_uri: UNIFIED_REDIRECT_NEW, response_type: "code", state: USER,
    });
    expect(u.searchParams.has("scope")).toBe(false);
  });
  it("콜백 파일이 그 경로에 있고 같은 상수로 교환한다", () => {
    const src = readFileSync("src/app/api/automation/instagram/instagram/callback/unified/route.ts", "utf8");
    expect(src).toContain("exchangeUnifiedCode(code, pair.appId, pair.appSecret, UNIFIED_REDIRECT_NEW)");
    expect(src).toContain("user.id !== state");
    expect(src).toContain("checkProgramAccessApi()");
    expect(src).not.toContain("exchangeForLongLivedFacebookToken");
  });
});

describe("2. 코드 교환·계정 찾기(가짜 응답)", () => {
  it("교환: graph.facebook.com v27.0, 만료 값 없으면 null(만료 없음), 있으면 그 값", async () => {
    const { exchangeUnifiedCode } = await import("@/server/kit-instagram/lib/instagram/client");
    const a = mockFetch([{ status: 200, body: { access_token: "SUAT-1" } }]);
    expect(await exchangeUnifiedCode("CODE", APP_ID, "s".repeat(32), "https://r")).toEqual({ accessToken: "SUAT-1", expiresInSeconds: null });
    const u = new URL(a.calls[0]!);
    expect(`${u.origin}${u.pathname}`).toBe("https://graph.facebook.com/v27.0/oauth/access_token");
    expect(u.searchParams.get("code")).toBe("CODE");
    expect(u.searchParams.get("redirect_uri")).toBe("https://r");
    a.spy.mockRestore();
    const b = mockFetch([{ status: 200, body: { access_token: "SUAT-2", expires_in: 0 } }, { status: 200, body: { access_token: "SUAT-3", expires_in: 5184000 } }]);
    expect((await exchangeUnifiedCode("C", APP_ID, "s".repeat(32), "https://r")).expiresInSeconds).toBeNull();
    expect((await exchangeUnifiedCode("C", APP_ID, "s".repeat(32), "https://r")).expiresInSeconds).toBe(5184000);
    b.spy.mockRestore();
  });
  it("교환 실패·토큰 없음은 쉬운 말 오류(토큰 값 없음)", async () => {
    const { exchangeUnifiedCode } = await import("@/server/kit-instagram/lib/instagram/client");
    mockFetch([{ status: 400, body: { error: { message: "Invalid verification code format." } } }, { status: 200, body: {} }]);
    await expect(exchangeUnifiedCode("C", APP_ID, "s".repeat(32), "https://r")).rejects.toThrow("Invalid verification code format.");
    await expect(exchangeUnifiedCode("C", APP_ID, "s".repeat(32), "https://r")).rejects.toThrow("통합 로그인 토큰을 받지 못했습니다");
  });
  it("계정: /me/assigned_instagram_accounts?fields=id,username, 여러 쪽 이어 읽기, 후보는 pageId=igUserId·pageName 빈 값", async () => {
    const { findUnifiedInstagramAccounts } = await import("@/server/kit-instagram/lib/instagram/client");
    const next = "https://graph.facebook.com/v27.0/me/assigned_instagram_accounts?after=X";
    const { calls } = mockFetch([
      { status: 200, body: { data: [{ id: "1784", username: "wonderful" }], paging: { next } } },
      { status: 200, body: { data: [{ id: "1785", username: "second" }, { username: "no-id" }], paging: {} } },
    ]);
    expect(await findUnifiedInstagramAccounts("SUAT")).toEqual([
      { pageId: "1784", pageName: "", igUserId: "1784", igUsername: "wonderful" },
      { pageId: "1785", pageName: "", igUserId: "1785", igUsername: "second" },
    ]);
    const u = new URL(calls[0]!);
    expect(`${u.origin}${u.pathname}`).toBe("https://graph.facebook.com/v27.0/me/assigned_instagram_accounts");
    expect(u.searchParams.get("fields")).toBe("id,username");
    expect(calls[1]).toBe(next);
    expect(calls.some((c) => c.includes("/me/accounts"))).toBe(false); // 페이지 목록 안 씀
  });
  it("다음 쪽 주소가 다른 호스트면 따라가지 않는다", async () => {
    const { findUnifiedInstagramAccounts } = await import("@/server/kit-instagram/lib/instagram/client");
    const { calls } = mockFetch([{ status: 200, body: { data: [{ id: "1", username: "a" }], paging: { next: "https://evil.example/steal" } } }]);
    expect(await findUnifiedInstagramAccounts("SUAT")).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });
  it("계정이 없으면 권한 확인 안내", async () => {
    const { findUnifiedInstagramAccounts } = await import("@/server/kit-instagram/lib/instagram/client");
    mockFetch([{ status: 200, body: { data: [] } }]);
    await expect(findUnifiedInstagramAccounts("SUAT")).rejects.toThrow("instagram_basic·instagram_content_publish");
  });
});

describe("3. 게시 호스트", () => {
  it("모든 방식이 graph.facebook.com(graph.instagram.com 갈래는 2026-12-06 BYOK 삭제와 함께 없어짐)", async () => {
    const { graphBaseFor } = await import("@/server/kit-instagram/lib/instagram/publish");
    expect(graphBaseFor("unified_login")).toBe("https://graph.facebook.com/v21.0");
    expect(graphBaseFor("facebook_login")).toBe("https://graph.facebook.com/v21.0");
    expect(graphBaseFor("instagram_login")).toBe("https://graph.facebook.com/v21.0");
    expect(readFileSync("src/server/kit-instagram/lib/instagram/publish.ts", "utf8")).not.toContain("https://graph.instagram.com");
  });
  it("공용 계정 게시 권한·카드뉴스 방식 값에 unified_login이 들어 있다(페이지 없이도 게시 가능)", () => {
    const m = readFileSync("src/server/kit-instagram/lib/instagram/memberAccount.ts", "utf8");
    expect(m).toContain('unified_login: ["instagram_basic", "instagram_content_publish"],');
    expect(m).toContain('(a.authMethod !== "facebook_login" || pageId)');
    const c = readFileSync("src/server/kit-instagram/lib/cardnews/instagram/memberAccount.ts", "utf8");
    expect(c).toContain('return v === "facebook_login" || v === "unified_login" ? v : null;');
    // 삭제된 BYOK 방식 권한 표는 두 곳 모두 없음
    expect(m).not.toContain("instagram_business_");
    expect(c).not.toContain("instagram_business_");
  });
});

describe("4. 연결 시작 서버 액션(method=unified_login)", () => {
  const form = (method: string) => { const f = new FormData(); f.set("method", method); return f; };
  const run = async (method: string) => {
    const { connectInstagramAccountAction } = await import("@/server/kit-instagram/lib/actions/accounts");
    try {
      await connectInstagramAccountAction(form(method));
    } catch (e) {
      if (e instanceof RedirectSignal) return e.url;
      throw e;
    }
    throw new Error("redirect 없음");
  };
  it("Facebook 앱 ID·시크릿 + 구성 ID → 통합 로그인 창(config_id, 새 콜백)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.facebook_app_secret = "s".repeat(32);
    keys.unified_config_id = CONFIG_ID;
    const u = new URL(await run("unified_login"));
    expect(u.searchParams.get("config_id")).toBe(CONFIG_ID);
    expect(u.searchParams.get("client_id")).toBe(APP_ID);
    expect(u.searchParams.get("redirect_uri")).toBe(`${SITE}/api/automation/instagram/instagram/callback/unified`);
    expect(u.searchParams.has("scope")).toBe(false);
  });
  it("옛 Instagram 앱(meta) 쌍만 있으면 쓰지 않고 Facebook 앱 키 안내(2026-12-06 meta 대체 삭제)", async () => {
    keys.meta_app_id = "555555555";
    keys.meta_app_secret = "s".repeat(32);
    keys.unified_config_id = CONFIG_ID;
    const url = await run("unified_login");
    expect(url.startsWith("/admin/automation/instagram/settings?error=connect_failed")).toBe(true);
    expect(decodeURIComponent(url)).toContain("Facebook 앱 ID와 시크릿 코드를 함께");
  });
  it("통합 로그인은 Facebook 앱 쌍 + instagram_unified_config_id만 쓴다(옛 meta·instagram_app 칸 값은 무시)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.facebook_app_secret = "s".repeat(32);
    keys.unified_config_id = CONFIG_ID;
    keys.meta_app_id = "555555555";
    keys.meta_app_secret = "m".repeat(32);
    const u = new URL(await run("unified_login"));
    expect(u.searchParams.get("client_id")).toBe(APP_ID);
    expect(u.searchParams.get("config_id")).toBe(CONFIG_ID);
    // 키트 키 → 사이트 키: 통합 로그인이 쓰는 세 칸은 Facebook 짝과 구성 ID, Instagram 앱 칸 대체 없음
    const { KIT_TO_SITE_KEY } = await import("@/server/kit-instagram/lib/operatorKeys");
    expect([KIT_TO_SITE_KEY.facebook_app_id, KIT_TO_SITE_KEY.facebook_app_secret, KIT_TO_SITE_KEY.unified_config_id]).toEqual(["facebook_app_id", "facebook_app_secret", "instagram_unified_config_id"]);
    expect(Object.values(KIT_TO_SITE_KEY) as string[]).not.toContain("instagram_app_id");
    expect(Object.values(KIT_TO_SITE_KEY) as string[]).not.toContain("instagram_app_secret");
    // 연결 시작·두 콜백 소스에 옛 칸 이름이 없다
    for (const f of [
      "src/server/kit-instagram/lib/actions/accounts.ts",
      "src/server/kit-instagram/lib/apiKeys.ts",
      "src/app/api/automation/instagram/instagram/callback/route.ts",
      "src/app/api/automation/instagram/instagram/callback/unified/route.ts",
    ]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/meta_app_(id|secret)|instagram_app_(id|secret)/);
    }
  });
  it("구성 ID 없음·숫자 아님 → 설정 화면 안내(로그인 창으로 안 감)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.facebook_app_secret = "s".repeat(32);
    for (const bad of [null, "abc123456", "12"]) {
      keys.unified_config_id = bad;
      const url = await run("unified_login");
      expect(url.startsWith("/admin/automation/instagram/settings?error=connect_failed")).toBe(true);
      expect(decodeURIComponent(url)).toContain("통합 로그인 구성 ID");
    }
  });
  it("앱 쌍이 없으면 Facebook 앱 키 안내", async () => {
    keys.unified_config_id = CONFIG_ID;
    expect(decodeURIComponent(await run("unified_login"))).toContain("Facebook 앱 ID와 시크릿 코드를 함께");
  });
  it("Facebook 방식·모르는 값은 예전 그대로, 옛 instagram_login 값도 Facebook 창으로(BYOK 2026-12-06 삭제)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.facebook_app_secret = "s".repeat(32);
    keys.meta_app_id = "555555555";
    const fb = new URL(await run("facebook_login"));
    expect(fb.searchParams.get("scope")).toContain("pages_show_list");
    expect(fb.searchParams.has("config_id")).toBe(false);
    expect(new URL(await run("weird")).searchParams.get("scope")).toContain("pages_show_list");
    const old = new URL(await run("instagram_login"));
    expect(old.origin).toBe("https://www.facebook.com");
    expect(old.searchParams.get("scope")).toContain("pages_show_list");
    expect(old.searchParams.get("client_id")).toBe(APP_ID); // meta 칸(555555555)이 아니라 Facebook 쌍
  });
});

describe("4-b. 같은 칸 쌍: Facebook 앱 ID만 있고 시크릿 없음 + 옛 Instagram 앱 쌍 → 연결하지 않음(2026-12-06 meta 대체 삭제)", () => {
  const run = async (method: string) => {
    const { connectInstagramAccountAction } = await import("@/server/kit-instagram/lib/actions/accounts");
    const f = new FormData();
    f.set("method", method);
    try {
      await connectInstagramAccountAction(f);
    } catch (e) {
      if (e instanceof RedirectSignal) return e.url;
      throw e;
    }
    throw new Error("redirect 없음");
  };
  it("연결 시작은 meta 쌍으로 가지 않고 Facebook 앱 키 안내(facebook_login·unified_login 모두)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.meta_app_id = "555555555";
    keys.meta_app_secret = "m".repeat(32);
    keys.unified_config_id = CONFIG_ID;
    for (const m of ["facebook_login", "unified_login"]) {
      const url = await run(m);
      expect(url.startsWith("/admin/automation/instagram/settings?error=connect_failed"), m).toBe(true);
      expect(decodeURIComponent(url)).toContain("Facebook 앱 ID와 시크릿 코드를 함께");
    }
  });
  it("Facebook 콜백도 meta 쌍으로 코드 교환하지 않음(Meta 호출 없음)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.meta_app_id = "555555555";
    keys.meta_app_secret = "m".repeat(32);
    const spy = vi.spyOn(globalThis, "fetch");
    const { GET } = await import("@/app/api/automation/instagram/instagram/callback/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest(`${SITE}/api/automation/instagram/instagram/callback?code=C&state=${USER}`));
    const loc = res.headers.get("location") ?? "";
    expect(loc.startsWith(`${SITE}/admin/automation/instagram/settings?error=connect_failed&reason=`)).toBe(true);
    expect(decodeURIComponent(loc)).toContain("Facebook 앱 ID와 시크릿 코드를 함께");
    expect(spy).not.toHaveBeenCalled();
  });
  it("두 쌍 모두 불완전하면 연결 시작에서 Facebook 앱 키 안내(Meta로 안 감)", async () => {
    keys.facebook_app_id = APP_ID;
    keys.meta_app_secret = "m".repeat(32);
    const url = await run("facebook_login");
    expect(url.startsWith("/admin/automation/instagram/settings?error=connect_failed")).toBe(true);
    expect(decodeURIComponent(url)).toContain("Facebook 앱 ID와 시크릿 코드를 함께");
  });
});

describe("5. 확정 저장(confirmInstagramAccountAction)", () => {
  const confirm = async (pageId: string) => {
    const { confirmInstagramAccountAction } = await import("@/server/kit-instagram/lib/actions/accounts");
    const f = new FormData();
    f.set("pageId", pageId);
    try {
      await confirmInstagramAccountAction(f);
    } catch (e) {
      if (e instanceof RedirectSignal) return e.url;
      throw e;
    }
    throw new Error("redirect 없음");
  };
  it("통합 로그인: auth_method unified_login, page_id null, 만료 null", async () => {
    keys.facebook_app_id = APP_ID;
    keys.facebook_app_secret = "s".repeat(32);
    cookieValue = `sealed:${JSON.stringify({ accessToken: "SUAT", expiresInSeconds: null, authMethod: "unified_login", candidates: [{ pageId: "1784", pageName: "", igUserId: "1784", igUsername: "wonderful" }] })}`;
    expect(await confirm("1784")).toBe("/admin/automation/instagram/settings?connected=1");
    expect(saved.insta).toEqual([{ ig_user_id: "1784", ig_username: "wonderful", page_id: null, auth_method: "unified_login", access_token: "SUAT", token_expires_at: null }]);
    expect(saved.shared[0]).toMatchObject({ igUserId: "1784", pageId: null, authMethod: "unified_login", tokenExpiresAt: null, appId: APP_ID });
  });
  it("방식 값 없는 예전 쿠키는 facebook_login 그대로(페이지·60일 만료)", async () => {
    cookieValue = `sealed:${JSON.stringify({ accessToken: "LL", expiresInSeconds: 5184000, candidates: [{ pageId: "P1", pageName: "페이지", igUserId: "IG1", igUsername: "a" }] })}`;
    await confirm("P1");
    const row = saved.insta[0] as { auth_method: string; page_id: string; token_expires_at: string };
    expect(row.auth_method).toBe("facebook_login");
    expect(row.page_id).toBe("P1");
    expect(new Date(row.token_expires_at).getTime()).toBeGreaterThan(Date.now() + 59 * 86400_000);
  });
  it("모르는 방식 값은 facebook_login으로 본다", async () => {
    const { pendingAuthMethod } = await import("@/server/kit-instagram/lib/instagram/pendingConnection");
    expect(pendingAuthMethod({})).toBe("facebook_login");
    expect(pendingAuthMethod({ authMethod: "instagram_login" as never })).toBe("facebook_login");
    expect(pendingAuthMethod({ authMethod: "unified_login" })).toBe("unified_login");
  });
});

describe("6. 콜백(가짜 응답)", () => {
  const call = async (qs: string) => {
    const { GET } = await import("@/app/api/automation/instagram/instagram/callback/unified/route");
    const { NextRequest } = await import("next/server");
    return GET(new NextRequest(`${SITE}/api/automation/instagram/instagram/callback/unified?${qs}`));
  };
  it("성공: 교환 1번 + 계정 1번, 봉투 쿠키(unified_login·만료 없음)로 선택 화면", async () => {
    keys.facebook_app_id = APP_ID;
    keys.facebook_app_secret = "s".repeat(32);
    const { calls } = mockFetch([
      { status: 200, body: { access_token: "SUAT" } },
      { status: 200, body: { data: [{ id: "1784", username: "wonderful" }] } },
    ]);
    const res = await call(`code=C&state=${USER}`);
    expect(res.headers.get("location")).toBe(`${SITE}/admin/automation/instagram/accounts/select`);
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => c.includes("fb_exchange_token"))).toBe(false);
    const cookie = res.cookies.get("insta_pending_connection");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.value.startsWith("sealed:")).toBe(true);
    expect(JSON.parse(cookie!.value.slice(7))).toEqual({
      accessToken: "SUAT", expiresInSeconds: null, authMethod: "unified_login",
      candidates: [{ pageId: "1784", pageName: "", igUserId: "1784", igUsername: "wonderful" }],
    });
  });
  it("state가 다른 회원이면 로그인으로, 오류·코드 없음은 설정 화면으로(Meta 호출 없음)", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect((await call("code=C&state=other")).headers.get("location")).toBe(`${SITE}/login`);
    expect((await call("error=access_denied")).headers.get("location")).toBe(`${SITE}/admin/automation/instagram/settings?error=connect_failed`);
    expect(spy).not.toHaveBeenCalled();
  });
  it("앱 시크릿이 없으면 설정 화면으로(Meta 호출 없음)", async () => {
    keys.facebook_app_id = APP_ID;
    const spy = vi.spyOn(globalThis, "fetch");
    const loc = (await call(`code=C&state=${USER}`)).headers.get("location") ?? "";
    expect(loc.startsWith(`${SITE}/admin/automation/instagram/settings?error=connect_failed&reason=`)).toBe(true);
    expect(decodeURIComponent(loc)).toContain("Facebook 앱 ID와 시크릿 코드를 함께");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("7. 키 이름·DB 제약", () => {
  it("키트 unified_config_id ↔ 공용 instagram_unified_config_id, 숫자 형식, 비밀값 칸 아님", async () => {
    const { KIT_TO_SITE_KEY } = await import("@/server/kit-instagram/lib/operatorKeys");
    const { API_KEY_SPECS, isApiKeyProvider } = await import("@/server/distribution/api-keys/core");
    expect(KIT_TO_SITE_KEY.unified_config_id).toBe("instagram_unified_config_id");
    expect(isApiKeyProvider("instagram_unified_config_id")).toBe(true);
    const p = API_KEY_SPECS.instagram_unified_config_id.pattern;
    expect(p.test(CONFIG_ID)).toBe(true);
    for (const bad of ["abc", "1234", "12345678901234567890123456789012345", " 123456"]) expect(p.test(bad)).toBe(false);
  });
  it("migration은 두 제약만 넓힌다(기존 값 그대로, 표·함수 변경 없음)", () => {
    const sql = readFileSync("supabase/migrations/20261205120000_instagram_unified_login.sql", "utf8");
    const code = sql.replace(/--.*$/gm, "");
    expect(code).toContain("array['facebook_login','instagram_login','unified_login']");
    expect(code).toContain("'instagram_unified_config_id'");
    expect(code.match(/alter table/g)).toHaveLength(4);
    expect(code).not.toMatch(/\b(update|delete|insert|create|grant|revoke)\b/i);
  });
});
