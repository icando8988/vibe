import { afterEach, describe, expect, it, vi } from "vitest";

// 2026-12-05 Threads 연결 사전 점검: 키트 안내 화면이 보여 주는 콜백 주소 = 공용 OAuth가 실제로 보내는 redirect_uri.
// 다르면 Meta 앱에 안내 주소만 등록한 경우 인증 창에서 redirect_uri 불일치로 거절된다.
const SITE = "https://vibe-ten-nu.vercel.app";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Threads 콜백 주소 안내 = 실제 redirect_uri", () => {
  it("같은 사이트 주소에서 두 값이 글자까지 같다", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    const { THREADS_REDIRECT_NEW, THREADS_REDIRECT_OLD } = await import("@/kits/threads/lib/oauthRedirect");
    const { loadThreadsOAuthConfig } = await import("@/server/distribution/threads/oauth/config");
    const cfg = loadThreadsOAuthConfig({
      THREADS_APP_ID: "123456789012345",
      THREADS_APP_SECRET: "0123456789abcdef0123456789abcdef",
      DISTRIBUTION_TOKEN_KEY: `v1:${Buffer.alloc(32, 7).toString("base64")}`,
      NEXT_PUBLIC_SITE_URL: SITE,
    });
    expect(cfg.status).toBe("ok");
    if (cfg.status !== "ok") return;
    expect(THREADS_REDIRECT_NEW).toBe(cfg.config.redirectUri);
    expect(THREADS_REDIRECT_NEW).toBe(`${SITE}/api/distribution/oauth/threads/callback`);
    expect(THREADS_REDIRECT_OLD()).toBe(THREADS_REDIRECT_NEW);
  });

  it("사이트 주소 끝 빗금이 있어도 같은 주소", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", `${SITE}/`);
    const { THREADS_REDIRECT_NEW } = await import("@/kits/threads/lib/oauthRedirect");
    expect(THREADS_REDIRECT_NEW).toBe(`${SITE}/api/distribution/oauth/threads/callback`);
  });
});
