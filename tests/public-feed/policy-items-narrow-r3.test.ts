import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// R3: 300px 이하에서 정책 표 카드 옆 여백을 줄여 처리방침 5조 요청 센터 주소가 넘치지 않게 한다
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("정책 표 아주 좁은 화면 여백(R3)", () => {
  it("300px 이하 묶음 안에서 카드 옆 여백을 줄인다", () => {
    const start = css.indexOf("@media (max-width: 300px) {\n  .ds-draft-banner");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("\n}\n", start));
    expect(block).toContain(".app-prose .ds-policy-items li { padding-inline: .4rem; }");
  });
});
