/**
 * 게시 스위치 화면 L1(Design DESIGN-LIVE-CONTROLS-R3-7A6BC0F3-CHECK 2절): 좁은 폭 확인 칸 글 폭 보완 CSS가 남아 있는지.
 * 실제 px는 Design 실측 몫. 여기서는 규칙 문장과 범위(확인 칸이 든 곳만)를 지킨다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
const block = (q: string) => {
  const i = css.indexOf(`@media (max-width: ${q}`);
  expect(i).toBeGreaterThan(-1);
  const rest = css.slice(i);
  return rest.slice(0, rest.indexOf("\n}\n") + 3);
};

describe("L1 확인 칸 좁은 폭 CSS", () => {
  it("420px 이하: 확인 칸이 든 카드·묶음 틀만 여백 줄임", () => {
    const b = block("420px) {\n  main.dc-console section.dc-card:has(.ds-confirm-check)");
    expect(b).toContain("main.dc-console section.dc-card:has(.ds-confirm-check) { padding-inline: .75rem; }");
    expect(b).toContain("main.dc-console .ds-editor-fields fieldset:has(> .ds-confirm-check) { padding-inline: .6rem; }");
  });
  it("300px 이하: 여백 더 줄이고 틀 좌우 테두리 없앰, 간격 .4rem", () => {
    const b = block("300px) {\n  main.dc-console section.dc-card:has(.ds-confirm-check)");
    expect(b).toContain("main.dc-console section.dc-card:has(.ds-confirm-check) { padding-inline: .5rem; }");
    expect(b).toContain("main.dc-console .ds-editor-fields fieldset:has(> .ds-confirm-check) { padding-inline: 0; border-inline: 0; border-radius: 0; }");
    expect(b).toContain("main.dc-console .ds-confirm-check { gap: .4rem; }");
  });
  it("범위: 모든 카드·틀에 거는 규칙이 아님(:has로 확인 칸 있는 곳만)", () => {
    const l1 = css.slice(css.indexOf("/* FRONT-L1"), css.indexOf("/* FRONT-L1") + 1200);
    for (const line of l1.split("\n").filter((x) => x.includes("padding-inline"))) expect(line).toContain(":has(");
  });
});
