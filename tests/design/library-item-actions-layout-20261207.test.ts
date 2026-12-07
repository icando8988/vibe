import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 자료실 카드 안 「이름 바꾸기」·「삭제」 배치(Design 12-07, BE-LIBRARY-FIX 위). 넓은 화면은 한 줄, 좁은 화면은 둘 다 카드 폭. */
describe("자료실 카드 단추 배치", () => {
  const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
  it("기본은 한 칸(위아래), 카드가 기준 크기(container)", () => {
    expect(css).toContain(".ds-lib-card { container-type: inline-size; }");
    expect(css).toContain(".ds-lib-card .ds-lib-item-actions:not(.ds-lib-rename) { display: grid; grid-template-columns: minmax(0, 1fr); }");
  });
  it("카드 안쪽 16rem 이상·단추 둘일 때만 한 줄, 삭제 확인(셋)은 늘 위아래, 글자 줄바꿈 막지 않음", () => {
    expect(css).toContain("@container (min-width: 16rem) { .ds-lib-card .ds-lib-item-actions:not(.ds-lib-rename):not(:has(> .ds-button:nth-of-type(3))) { grid-template-columns: minmax(0, 1fr) auto; } }");
    expect(css).not.toContain(".ds-lib-item-actions .ds-button { justify-content: center; padding-inline: .6rem; white-space: nowrap; }");
  });
});
