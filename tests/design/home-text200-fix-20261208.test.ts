import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN-HOME-TEXT200-FIX(12-08): 글자 크기 200%(폭 320·360)에서 홈 출항일 끝이 잘리고, 여정 카드 "약 400일"이 카드 밖으로 나가고,
 * 꼬리표가 "계/획"으로 끊기던 것. 화면 폭(@media 300px) 대신 글자 크기를 따라가는 규칙으로 바꿨다. 보통 크기 화면은 그대로.
 */
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("홈 글자 200% 보정", () => {
  it("히어로 출항일만 한 덩어리 상자로 줄바꿈 허용, 문장 속 날짜는 nowrap 그대로", () => {
    expect(css).toContain(".ds-hero-photo-facts .ds-date-tbd { display: inline-block; max-width: 100%; white-space: normal; word-break: keep-all; }");
    expect(css).toContain(".ds-date-tbd { white-space: nowrap; }");
  });

  it("여정 카드 칸 최소 폭은 글자 크기(em) 기준", () => {
    expect(css).toContain(".ds-metric-group--journey .ds-metric-list { grid-template-columns: repeat(auto-fit, minmax(max(7em, calc((100% - 2rem) / 3)), 1fr)); }");
    expect(css).toContain(".ds-metric-group--journey .ds-metric-list { grid-template-columns: repeat(auto-fit, minmax(max(5.5em, calc(50% - .5rem)), 1fr)); }");
    expect(css).not.toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .ds-metric-group--journey .ds-metric:first-child");
  });

  it("꼬리표는 nowrap 대신 keep-all, 카드 여백은 카드 자리 폭 9% 이하(vw 아님)", () => {
    expect(css).toMatch(/\.ds-metric-kind \{[^}]*word-break: keep-all;[^}]*\}/);
    expect(css).not.toMatch(/\.ds-metric-kind \{[^}]*nowrap/);
    expect(css).toContain(".ds-metric-group { margin: 0; padding: min(1.3rem, 9%);");
  });
});
