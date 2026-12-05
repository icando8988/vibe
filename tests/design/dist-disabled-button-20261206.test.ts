import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN-DIST-DISABLED-BUTTON(2026-12-06 주인님 지시 "텍스트 글자 안보이잖아 잘보이게 버튼 디자인 다시 해"):
 * 콘텐츠 배포 콘솔의 꺼진 단추는 반투명(.7) 없이 회색 바탕·짙은 회색 글자·점선 테두리.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe("꺼진 단추 공통 규칙", () => {
  const d = src("src/styles/design.css");
  const g = src("src/app/globals.css");
  it("한 규칙으로 콘솔·배포 화면 모두", () => {
    expect(d).toContain(":is(.dc-console, .ds-distribution, body:has(.ds-header--admin)) .ds-button.ds-button:disabled:not(:is(.kit-blog, .kit-instagram, .kit-threads) *) { opacity: 1; cursor: not-allowed; color: var(--ds-muted); background: #eef1f6; border: 2px dashed var(--ds-muted); box-shadow: none; }");
    expect(d).toContain(":is(.dc-console, .ds-distribution, body:has(.ds-header--admin)) .ds-button.ds-button:disabled:not(:is(.kit-blog, .kit-instagram, .kit-threads) *) { color: GrayText; border-color: GrayText; }");
  });
  it("반투명 옛 규칙 없음", () => {
    expect(d).not.toContain(".ds-distribution .ds-button:disabled { opacity: .7");
    expect(g).not.toContain(".dc-console .ds-button:disabled");
    expect(g).toContain(".dc-console fieldset:disabled input, .dc-console fieldset:disabled select, .dc-console fieldset:disabled textarea { cursor: not-allowed; opacity: .7; background: #eef1f6; }");
  });
  it("글자 대비 4.5 이상", () => {
    expect(d).toContain("--ds-muted: #526178;");
    const a = lum("#526178"), b = lum("#eef1f6");
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
