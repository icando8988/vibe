import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** design.css에서 쓰는 곳 없는 규칙 정리 2차(DESIGN-CSS-UNUSED-RULES-R2, 12-08). 묶음 선택자는 쓰는 쪽만 남긴다. */
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("안 쓰는 CSS 규칙 정리 2차", () => {
  it("옛 홈 히어로 칸·여정 메모 카드·안 쓰는 이름이 남지 않음", () => {
    expect(css).not.toMatch(/ds-hero-grid|ds-journey-note|ds-note-heading|ds-route-art|ds-profile--no-photo|ds-status-notice/);
  });

  it("묶음 선택자의 쓰는 쪽은 그대로", () => {
    expect(css).toContain("  .ds-steps { grid-template-columns: 1fr; }"); // 12-10 밤 한 줄 꼬리말로 .ds-footer-grid는 쓰는 곳이 없어 뺐다
    expect(css).not.toContain("ds-footer-grid");
    expect(css).not.toMatch(/ds-process-section|ds-closing/); // 12-11 홈 하단 정리: 바탕 띠·책 구역 규칙은 쓰는 곳이 없어 뺐다
    expect(css).toContain('.ds-auth-panel [role="status"], .ds-auth-panel [role="alert"] { margin-bottom: 1.1rem; }');
    expect(css).toContain(".ds-profile:not(:has(> .ds-profile-photo)) { grid-template-columns: minmax(0, 1fr); max-width: 44rem; }");
  });
});
