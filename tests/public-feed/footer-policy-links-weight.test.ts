import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooter } from "@/components/site-footer";

// Design DESIGN-FOOTER-SIGNUP-OPEN-RENDER-20261203 F-1: 정책 링크 줄에서 처리방침만 굵게 보인다
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("꼬리말 정책 링크 굵기", () => {
  it("링크 줄 안 링크만 400, 다른 꼬리말 링크 700 규칙은 그대로", () => {
    expect(css.split(".ds-footer .ds-policy-links a { font-weight: 400; }").length - 1).toBe(1);
    expect(css).toContain(".ds-main .ds-text-link, .ds-footer a { display: inline-flex; align-items: center; gap: .6rem; min-height: 44px; padding-block: .35rem; font-weight: 700; }");
    expect(css.indexOf(".ds-footer .ds-policy-links a { font-weight: 400; }")).toBeGreaterThan(css.indexOf(".ds-footer a { display: inline-flex;"));
  });

  it("처리방침은 strong 안, 이용약관은 strong 없이", () => {
    const f = renderToStaticMarkup(createElement(SiteFooter));
    expect(f).toContain('<a href="/terms">이용약관</a>');
    expect(f).toContain('<a href="/privacy"><strong>개인정보 처리방침</strong></a>');
  });
});
