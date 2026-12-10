import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles/design.css", "utf8");
const layout = readFileSync("src/app/admin/layout.tsx", "utf8");

describe("관리자 A안(여정 사진 띠, 주인님 12-04 선택)", () => {
  it("관리자 머리에만 ds-header--admin을 붙이고, 남색 바탕과 금색 현재 표시를 쓴다", () => {
    expect(layout).toContain('<header className="ds-header ds-header--admin">');
    expect(css).toMatch(/\.ds-header--admin \{[^}]*background: var\(--admin-navy\);/);
    expect(css).toMatch(/\.ds-header--admin \.ds-nav a\[aria-current="page"\][^{]*\{[^}]*color: var\(--admin-gold\);/);
    // 공개 머리 기본 바탕은 그대로 흰색
    expect(css).toMatch(/^\.ds-header \{ border-bottom: 1px solid var\(--ds-line\); background: white; \}/m);
  });

  it("사진 띠 출처 글 규칙 없음(이미지 지침 DEC-IMAGE-NO-CAPTION-20261206(주인님 12-06)), 사진은 cover", () => {
    expect(css).not.toContain("ds-admin-band-credit");
    expect(css).toMatch(/\.ds-admin-band-media \{[^}]*object-fit: cover;/);
  });

  it("강제 색 모드에서는 사진과 어둡게 덮는 층, 위쪽 금선을 숨긴다(AGY 시안 12-10)", () => {
    expect(css).toMatch(/@media \(forced-colors: active\) \{\s*\.ds-admin-band-media, \.ds-admin-band::before, \.ds-admin-band::after \{ display: none; \}/);
  });
});
