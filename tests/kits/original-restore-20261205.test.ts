import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * 키트 원본 되돌리기 한 묶음(IT12master msg_8043da0a09cd·msg_2d2eb5c617b9, 보고서 DESIGN-KITS-BLOG-INSTA-ORIGINAL-DIFF-20261205-CC-DESIGN-01).
 * 1. 블로그·인스타 IS_STANDALONE=false 유지(카드뉴스·공용 연결 계정·기본 모델 그대로), 보이는 AIMaster·buylife만 정리
 * 2. 블로그 메뉴 글·설정 화면을 원본 v1.07 제목·칸 순서로  3. 키트 화면에서 사이트 꼬리말 숨김
 * 4. 쓰레드 상태 카드 6개 칸  5. 편집기 YouTube 아이콘 원본 모양
 */
const read = (p: string) => readFileSync(p, "utf8");
const SITE = "https://vibe-ten-nu.vercel.app";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("1. 블로그: 독립 모드는 그대로, 보이는 AIMaster·buylife만 정리", () => {
  it("IS_STANDALONE=false 유지 → 기본 본문 AI는 OpenAI 그대로", async () => {
    const dep = await import("@/app/admin/automation/blog/_lib/deployment");
    const models = await import("@/app/admin/automation/blog/_utils/ai/contentModels");
    expect(dep.IS_STANDALONE).toBe(false);
    expect(models.DEFAULT_CONTENT_PROVIDER).toBe("openai");
  });
  it("메인 주소·브랜드는 비어 '다른 프로그램 보기'가 숨고, 탭 제목에 '|' 찌꺼기가 없다", async () => {
    const dep = await import("@/app/admin/automation/blog/_lib/deployment");
    expect(dep.MAIN_SITE_URL).toBe("");
    expect(dep.BRAND_NAME).toBe("");
    expect(dep.brandTitle(dep.APP_TITLE)).toBe("블로그 포스팅 자동화");
    expect(dep.brandTitle(dep.APP_TITLE)).not.toContain("|");
    expect(read("src/app/admin/automation/blog/_components/BlogSidebar.tsx")).toContain("{MAIN_SITE_URL && (");
  });
  it("작업함 보내기 버튼·work-inbox는 독립 모드 갈래 그대로(꺼지지 않음)", () => {
    expect(read("src/app/admin/automation/blog/posts/[id]/page.tsx")).toContain("{!IS_STANDALONE && <SendToWorkspaceButton postId={post.id} />}");
    expect(read("src/app/api/automation/blog/work-inbox/route.ts")).toContain("if (IS_STANDALONE) {");
  });
  it("보관 기간 안내는 'AIMaster 저장소' 대신 '사이트 저장소'", () => {
    const n = read("src/app/admin/automation/blog/_components/settings/ImageStorageNotice.tsx");
    expect(n).toContain("사이트 저장소에 자동으로 저장됩니다");
    expect(n).not.toContain("첨부한 이미지는 AIMaster 저장소");
  });
  it("연동 매뉴얼 단추는 메인 주소와 따로 공개 매뉴얼 주소로 연다", async () => {
    const dep = await import("@/app/admin/automation/blog/_lib/deployment");
    expect(dep.GUIDE_SITE_URL).toBe("https://www.buylife.xyz");
    const g = read("src/app/admin/automation/blog/_components/settings/GuideLinkButton.tsx");
    expect(g).toContain("`${GUIDE_SITE_URL}/guides/${guideId}`");
    expect(g).not.toContain("MAIN_SITE_URL");
  });
});

describe("1. 인스타: 독립 모드는 그대로, Meta 등록 주소는 실제 OAuth와 같은 값", () => {
  it("IS_STANDALONE=false 유지 → 카드뉴스 화면·메뉴·예약 게시 갈래 그대로", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    const dep = await import("@/server/kit-instagram/lib/deployment");
    expect(dep.IS_STANDALONE).toBe(false);
    expect(read("src/app/admin/automation/instagram/cardnews/layout.tsx")).toContain('if (IS_STANDALONE) redirect("/admin/automation/instagram/dashboard");');
    expect(read("src/components/kit-instagram/layout/Sidebar.tsx")).toContain("카드뉴스 스튜디오");
    expect(read("src/app/api/automation/instagram/posts/dispatch-member/route.ts")).toContain("if (!IS_STANDALONE) await dispatchCardnewsPosts(10, { userId });");
  });
  it("앱 도메인 = 리디렉션 주소(Facebook·통합 로그인 방식, 새·옛 갈래 모두)의 호스트", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    const r = await import("@/server/kit-instagram/lib/oauthRedirect");
    expect(r.META_APP_DOMAIN).toBe("vibe-ten-nu.vercel.app");
    for (const uri of [r.FACEBOOK_REDIRECT_NEW, r.FACEBOOK_REDIRECT_FOR("new"), r.FACEBOOK_REDIRECT_FOR("old"), r.UNIFIED_REDIRECT_NEW, r.UNIFIED_REDIRECT_FOR("old")]) {
      expect(new URL(uri).host).toBe(r.META_APP_DOMAIN);
    }
    expect(r.FACEBOOK_REDIRECT_NEW).toBe(`${SITE}/api/automation/instagram/instagram/callback`);
    expect(r.UNIFIED_REDIRECT_NEW).toBe(`${SITE}/api/automation/instagram/instagram/callback/unified`);
    // Instagram 로그인(BYOK) 주소는 2026-12-06 삭제
    expect("INSTAGRAM_REDIRECT_NEW" in r).toBe(false);
  });
  it("사이트 주소 끝 빗금이 있어도 같은 호스트, 주소가 비면 빈 값(화면이 깨지지 않음)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", `${SITE}/`);
    const r1 = await import("@/server/kit-instagram/lib/oauthRedirect");
    expect(r1.META_APP_DOMAIN).toBe("vibe-ten-nu.vercel.app");
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    const r2 = await import("@/server/kit-instagram/lib/oauthRedirect");
    expect(r2.META_APP_DOMAIN).toBe("");
  });
  it("설정 화면은 화면 안내와 실제 OAuth가 같은 상수를 쓴다(buylife.xyz 고정 글자 없음)", () => {
    const s = read("src/app/admin/automation/instagram/settings/page.tsx");
    expect(s).toContain("<CopyAddress value={META_APP_DOMAIN} />");
    expect(s).toContain("<CopyAddress value={FACEBOOK_REDIRECT_NEW} />");
    expect(s).toContain("<CopyAddress value={UNIFIED_REDIRECT_NEW} />");
    expect(s).not.toContain('"buylife.xyz"');
    const a = read("src/server/kit-instagram/lib/actions/accounts.ts");
    expect(a).not.toContain("getInstagramAuthorizeUrl"); // BYOK 연결 시작 2026-12-06 삭제
    expect(a).toContain("getUnifiedAuthorizeUrl(user.id, appId, configId, UNIFIED_REDIRECT_NEW)");
    expect(a).toContain("getFacebookAuthorizeUrl(user.id, appId, FACEBOOK_REDIRECT_FOR(callbackMode))");
  });
});

describe("2. 블로그 메뉴·설정 화면 = 원본 v1.07", () => {
  it("메뉴 글은 원본 'API키등록·플랫폼연동'", () => {
    const side = read("src/app/admin/automation/blog/_components/BlogSidebar.tsx");
    expect(side).toContain('icon: "🔑", label: "API키등록·플랫폼연동" }');
    expect(side).not.toContain("API키·확장 설정");
  });
  it("제목 'API 키 설정', 칸 순서 키 → 확장 → 보관 기간 안내 → 📖 연동 매뉴얼", () => {
    const s = read("src/app/admin/automation/blog/settings/page.tsx");
    expect(s).toContain(">API 키 설정</h1>");
    expect(s).not.toContain("블로그 설정");
    const order = [">🤖 AI 모델 API 키</h2>", "{EXTENSION_ENABLED && <ExtensionSettings />}", "<ImageStorageNotice />", ">📖 연동 매뉴얼</h2>", "<GuideLinkButton key="];
    const at = order.map((t) => s.indexOf(t));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });
  it("키 칸만 사이트 공용 키 화면 링크(허용된 차이), 매뉴얼 단추 5개는 원본 글 번호", () => {
    const s = read("src/app/admin/automation/blog/settings/page.tsx");
    expect(s).toContain('href="/admin/distribution/connections#cn-keys"');
    expect(s).not.toContain("ApiKeyRow");
    expect(s.match(/guideId: "/g)?.length).toBe(5);
    expect(s).toContain("72d39d06-a7ca-4ab0-8327-f9bb085ac394");
  });
});

describe("3. 키트 화면에서만 사이트 꼬리말 숨김", () => {
  it("자동화 공통 틀이 꼬리말 규칙을 불러오고, 규칙은 키트 감싸개가 있을 때만 걸린다", () => {
    expect(read("src/app/admin/automation/layout.tsx")).toContain('import "./kit-shell.css";');
    const css = read("src/app/admin/automation/kit-shell.css");
    expect(css).toContain("body:has(.kit-blog, .kit-instagram, .kit-threads) > .ds-footer {");
    expect(css).toContain("display: none;");
    expect(css).not.toMatch(/ds-header|ds-nav/);
  });
  it("세 키트 틀은 모두 감싸개 클래스를 가진다", () => {
    expect(read("src/app/admin/automation/blog/layout.tsx")).toContain("kit-blog`}");
    expect(read("src/app/admin/automation/instagram/layout.tsx")).toContain('<div className="kit-instagram">');
    expect(read("src/app/admin/automation/threads/layout.tsx")).toContain('className="kit-threads ');
  });
  it("꼬리말 파일·맨 바깥 틀은 그대로(다른 화면 꼬리말 유지)", () => {
    expect(read("src/app/layout.tsx")).toContain("<SiteFooter />");
    expect(read("src/components/site-footer.tsx")).toContain('<footer className="ds-footer">');
  });
});

describe("4. 쓰레드 상태 카드 6개 칸", () => {
  it("카드 6개(원본 5 + 결과 확인 필요)에 맞춰 2·3·6칸(6칸은 1400 이상)", () => {
    const p = read("src/app/admin/automation/threads/page.tsx");
    expect(p).toContain('<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 min-[87.5rem]:grid-cols-6">');
    expect(p).not.toContain("sm:grid-cols-5");
    expect(p).toContain("publish_unknown: 0,");
  });
});

describe("5. 편집기 YouTube 아이콘 = 원본 lucide 0.563 youtube 모양", () => {
  it("비슷한 재생 아이콘(SquarePlay) 대신 원본 그림으로 만든다", () => {
    const e = read("src/app/admin/automation/blog/_components/RichTextEditor.tsx");
    expect(e).not.toContain("SquarePlay");
    expect(e).toContain("const YoutubeIcon = createLucideIcon('youtube', [");
    expect(e).toContain("M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17");
    expect(e).toContain("m10 15 5-3-5-3z");
  });
});
