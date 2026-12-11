import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

describe("HOME-01 사이트명 작심천일", () => {
  it("헤더·푸터·쪽 제목, 가칭 없음, 로그인 링크 유지, 공개 머리줄에 관리 링크 없음", () => {
    const header = renderToStaticMarkup(createElement(SiteHeader));
    expect(header).toContain('<a class="ds-brand" aria-label="작심천일 홈" href="/"><span class="ds-brand-symbol" aria-hidden="true">↗</span><span>작심천일</span></a>');
    expect(header).not.toContain("임시 이름");
    expect(header).toContain('href="/login"');
    expect(header).toContain('<a class="ds-account-link" href="/login">로그인/가입</a>');
    // SNS 관리 링크는 주인님 결정(12-09 가안)으로 공개 머리줄에서 뺐다. 관리자 화면 메뉴에는 그대로 있다.
    expect(header).not.toContain('SNS 관리');
    expect(header).not.toContain('/admin');
    expect(header).toContain('<a href="/about">도전 이야기</a><a href="/latest-content">최신콘텐츠</a><a href="/stories">이야기 목록</a><a href="/how-it-works">참여 안내</a><a href="/books">책 준비 안내</a>');
    const footer = renderToStaticMarkup(createElement(SiteFooter));
    // 12-10 밤 한 줄 꼬리말: 사이트 이름 줄은 뺐다(머리줄과 문서 제목에 그대로 있음)
    expect(footer).not.toContain("ds-footer-title");
    expect(footer).not.toContain("작심천일");
    const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(layout).toContain('default: "작심천일",');
    expect(layout).toContain('template: "%s | 작심천일",');
    expect(layout).toContain("robots: { index: false, follow: false }");
    for (const s of [header, footer, layout]) { expect(s).not.toContain("가칭"); expect(s).not.toMatch(/세계일주 ?· ?출판/); }
  });
});
