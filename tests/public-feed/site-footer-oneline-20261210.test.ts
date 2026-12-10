import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooter } from "@/components/site-footer";

/** 주인님 12-10 밤 최종(DESIGN-SITE-FOOTER-ONELINE-20261210 R2): 꼬리말은 "이용약관 | 개인정보 처리방침" 두 링크만 한 줄 */
const html = renderToStaticMarkup(createElement(SiteFooter));
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("한 줄 꼬리말", () => {
  it("링크는 약관과 처리방침 둘뿐, 처리방침은 굵게, 순서 그대로", () => {
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(["/terms", "/privacy"]);
    expect(html).toContain('<a href="/privacy"><strong>개인정보 처리방침</strong></a>');
    expect(text).toBe("이용약관 | 개인정보 처리방침");
  });

  it("뺀 문구가 남지 않는다", () => {
    for (const t of ["작심천일", "도전의 이야기와 책으로 만나는 여정", "비공개 검토용 화면", "문의와 정책", "공식 문의 연락처", "취소 및 환불", "참여 전 확인할 내용", "/how-it-works"]) expect(html).not.toContain(t);
    expect(html).not.toContain("<h2");
  });

  it("#contact 앵커와 포커스 받기는 링크 줄 묶음에 그대로, 가르는 막대는 읽기 프로그램에 넘기지 않음", () => {
    expect(html).toMatch(/<div id="contact" class="[^"]*ds-contact[^"]*" tabindex="-1">/);
    expect(html).toContain('<span class="ds-footer-sep" aria-hidden="true">|</span>');
  });

  it("CSS: 얇은 줄(위아래 1rem), 링크 줄은 줄바꿈 허용 flex, 링크 누름 칸 44px 규칙 유지", () => {
    expect(css).toContain(".ds-footer { background: var(--ds-surface); border-top: 1px solid var(--ds-line); padding-block: 1rem; }");
    expect(css).toContain(".ds-footer .ds-policy-links { display: flex; flex-wrap: wrap; align-items: center; column-gap: .75rem; margin: 0; }");
    expect(css).toContain(".ds-footer a { display: inline-flex; align-items: center; gap: .6rem; min-height: 44px;");
    expect(css).not.toMatch(/\.ds-footer-title|\.ds-footer h2/);
  });
});
