import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 홈 사진 히어로(DESIGN-HOME-PHOTO-REVISION-102) 뒤 쓰지 않던 지구본 부품·규칙 정리(DESIGN-HOME-GLOBE-UNUSED-CLEANUP, 12-08). */
const root = process.cwd();

describe("홈 지구본 정리", () => {
  it("지구본 부품 파일이 없고, design.css에 지구본 규칙이 남지 않음", () => {
    expect(existsSync(join(root, "src/components/home-hero-globe.tsx"))).toBe(false);
    const css = readFileSync(join(root, "src/styles/design.css"), "utf8");
    expect(css).not.toMatch(/ds-hero--globe|ds-hero-globe|--globe-/);
  });

  it("홈 사진 히어로 규칙은 그대로", () => {
    const css = readFileSync(join(root, "src/styles/design.css"), "utf8");
    expect(css).toContain(".ds-hero.ds-hero--photo {");
    expect(css).toContain(".ds-hero-photo-media img {");
    expect(readFileSync(join(root, "src/components/project-home.tsx"), "utf8")).toContain('className="ds-hero ds-hero--photo ds-hero--portrait"'); // FRONT-HOME-HERO-B(12-10): 글자 규칙은 --photo 그대로, 수정자 --portrait로 바탕 사진 뺌
  });
});
