import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * META_APP_DOMAIN 보강(IT12master msg_ef6d50cebc05, CC-BACKEND-01 2026-12-05).
 * 사이트 주소 설정(NEXT_PUBLIC_SITE_URL)이 잘못돼도 oauthRedirect를 불러오는 순간 멈추지 않고(빈 값),
 * 리디렉션 주소 값은 예전과 똑같으며, 설정 화면은 빈 값일 때 안내 문구를 보여 준다.
 */
const SITE = "https://vibe-ten-nu.vercel.app";
const load = () => import("@/server/kit-instagram/lib/oauthRedirect");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("잘못된 사이트 주소: 모듈 로드가 깨지지 않고 앱 도메인은 빈 값", () => {
  for (const bad of ["vibe-ten-nu.vercel.app", "https://", "http://exa mple.com", "://broken"]) {
    it(`NEXT_PUBLIC_SITE_URL="${bad}"`, async () => {
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", bad);
      const r = await load();
      expect(r.META_APP_DOMAIN).toBe("");
      // 리디렉션 주소는 예전 계산 그대로(사이트 주소 + 고정 경로)
      const origin = bad.trim().replace(/\/$/, "");
      expect(r.FACEBOOK_REDIRECT_NEW).toBe(`${origin}/api/automation/instagram/instagram/callback`);
      expect("INSTAGRAM_REDIRECT_NEW" in r).toBe(false); // BYOK 주소는 2026-12-06 삭제
    });
  }
  it("예약 게시 설정 모듈도 잘못된 주소에서 불러와진다(불러오는 순간 오류 없음)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "vibe-ten-nu.vercel.app");
    await expect(import("@/server/kit-instagram/lib/posts/schedulerConfig")).resolves.toBeTruthy();
    await expect(import("@/server/kit-instagram/lib/cardnews/instagram/schedulerConfig")).resolves.toBeTruthy();
  });
});

describe("정상 사이트 주소: 값과 OAuth 주소 불변", () => {
  it("앱 도메인 = 리디렉션 주소의 호스트, 주소 값은 예전과 같음", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", `${SITE}/`);
    const r = await load();
    expect(r.META_APP_DOMAIN).toBe("vibe-ten-nu.vercel.app");
    expect(r.FACEBOOK_REDIRECT_NEW).toBe(`${SITE}/api/automation/instagram/instagram/callback`);
    expect(r.FACEBOOK_REDIRECT_FOR("old")).toBe(r.FACEBOOK_REDIRECT_NEW);
    expect(r.UNIFIED_REDIRECT_NEW).toBe(`${SITE}/api/automation/instagram/instagram/callback/unified`);
    // Instagram 로그인(BYOK) 주소는 2026-12-06 주인님 지시로 삭제
    expect(Object.keys(r).filter((k) => k.startsWith("INSTAGRAM_REDIRECT"))).toEqual([]);
  });
  it("hostOfUrl: 빈 값·틀린 값은 빈 값, 정상 값은 호스트(포트 포함)", async () => {
    const { hostOfUrl } = await load();
    expect(hostOfUrl("")).toBe("");
    expect(hostOfUrl("not a url")).toBe("");
    expect(hostOfUrl("/api/automation/instagram/instagram/callback")).toBe("");
    expect(hostOfUrl("http://localhost:3000/x")).toBe("localhost:3000");
    expect(hostOfUrl(`${SITE}/api`)).toBe("vibe-ten-nu.vercel.app");
  });
});

describe("설정 화면: 빈 값이어도 그리고, 빈 값일 때 안내", () => {
  const s = readFileSync("src/app/admin/automation/instagram/settings/page.tsx", "utf8");
  it("화면을 그릴 때 new URL을 직접 부르지 않는다", () => {
    expect(s).not.toMatch(/new URL\(/);
    expect(s).toContain("const fbOldHost = hostOfUrl(FACEBOOK_REDIRECT_OLD());");
    expect(s).toContain("const oldHost = !fbOldHost || fbOldHost === META_APP_DOMAIN ? null : fbOldHost;");
  });
  it("앱 도메인이 비면 복사 칸 대신 안내 문구", () => {
    expect(s).toMatch(/\{META_APP_DOMAIN \? \(\s*<CopyAddress value=\{META_APP_DOMAIN\} \/>\s*\) : \(/);
    expect(s).toContain("사이트 주소 설정(NEXT_PUBLIC_SITE_URL)이 비어 있거나 https://로 시작하지 않아 앱 도메인을 보여 줄 수 없습니다.");
  });
});
