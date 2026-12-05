import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN-UNUSED-PREVIEW-CSS(2026-12-06, IT12master msg_c29e83c49a5e): Front가 쓰는 곳 0인 content-distribution-preview.tsx를 지운 뒤
 * 그 파일만 쓰던 design.css 규칙을 정리. 꺼진 단추 규칙(:is(.dc-console, .ds-distribution, …))은 그대로 둠.
 */
const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");

describe("미리보기 전용 규칙 정리", () => {
  it.each([".ds-channel-preview", ".ds-draft-paper", ".ds-preview-text", ".ds-preview-status", ".ds-input-error", ".ds-execution-result", ".ds-capabilities"])("%s 없음", (c) => {
    expect(css).not.toContain(c);
  });
  it(".ds-distribution은 꺼진 단추 규칙 두 줄에만", () => {
    expect(css.split(".ds-distribution").length - 1).toBe(2);
    expect(css.split(":is(.dc-console, .ds-distribution, body:has(.ds-header--admin))").length - 1).toBe(2);
  });
  it("위험 단추는 .ds-main 규칙으로 그대로", () => {
    expect(css).toContain(".ds-main .ds-button--danger { background: white; color: var(--ds-error); border-color: var(--ds-error); }");
    expect(css).toContain(".ds-main .ds-button--danger:not(:disabled):hover { background: var(--ds-error-soft); }");
  });
  it("지운 쓰레드 화면(threads-automation-view) 전용 규칙도 없음(12-06 51ee9727 뒤)", () => {
    expect(css).not.toContain(".ds-channel-options");
    expect(css).not.toContain(".ds-state-examples");
    expect(css).toContain(".ds-editor-fields label { font-weight: 700; }");
  });
});
