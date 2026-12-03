import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 관리 머리 로그아웃 단추(Tester 8bf643c5, Design DESIGN-ADMIN-NAV-SIGNOUT-BUTTON 4ded9646): 머리에도 단추 규칙이 있어야 한다.
describe("관리 머리 단추 규칙", () => {
  const lines = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8").split("\n");
  const rule = lines.find((line) => line.startsWith(".ds-header .ds-button {")) ?? "";

  it("머리 단추는 44px 이상 높이, 메뉴와 같은 글자(font: inherit, 650), 파란 2px 테두리", () => {
    expect(rule).toContain("min-height: 44px;");
    expect(rule).toContain("font: inherit;");
    expect(rule).toContain("font-weight: 650;");
    expect(rule).toContain("border: 2px solid var(--ds-blue-dark);");
    expect(rule).toContain("cursor: pointer;");
  });

  it("머리 안 폼은 여백 없이 줄에 붙는다", () => {
    expect(lines).toContain(".ds-header form { margin: 0; display: flex; }");
  });

  it("관리자 메뉴 링크만 낱말 단위로 줄바꿈한다", () => {
    expect(lines.some((line) => line.startsWith('.ds-header .ds-nav[aria-label="관리자 메뉴"] a { word-break: keep-all; }'))).toBe(true);
  });
});
