import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Design DESIGN-POLICY-PLAIN-WORDS-RENDER-20261203 P1: 정책 표는 480px 이하에서 한 칸
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("정책 표 쌓기 기준", () => {
  it("480px 이하에서 한 칸, 예전 360px 규칙은 없다", () => {
    expect(css.split("@media (max-width: 480px) { .ds-policy-items dl { grid-template-columns: minmax(0, 1fr); } }").length - 1).toBe(1);
    expect(css).not.toContain("@media (max-width: 360px) { .ds-policy-items dl");
  });

  it("넓은 화면은 두 칸(제목 칸 글자 폭, 값 칸 나머지) 그대로", () => {
    expect(css).toContain(".ds-policy-items dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: .2rem .8rem; margin: 0; }");
  });
});
