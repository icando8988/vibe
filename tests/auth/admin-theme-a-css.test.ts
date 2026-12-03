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

  it("사진 띠 출처는 900px 이하에서 글 흐름으로 내려 안내 문단과 겹치지 않는다", () => {
    const narrow = /@media \(max-width: 900px\) \{[^@]*\.ds-main \.ds-admin-band-credit \{ position: static;/.exec(css);
    expect(narrow).not.toBeNull();
    expect(css).toMatch(/\.ds-admin-band-media \{[^}]*object-fit: cover;/);
  });

  it("강제 색 모드에서는 사진과 어둡게 덮는 층을 숨긴다", () => {
    expect(css).toMatch(/@media \(forced-colors: active\) \{\s*\.ds-admin-band-media, \.ds-admin-band::before \{ display: none; \}/);
  });
});
