import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 자동화 세 화면 사진 띠 삭제(FRONT-AUTOMATION-NO-BAND, 주인님 12-06) 뒤 쓰는 곳 없는 띠 규칙 정리(Front 알림 msg_35a2158369d5). */
describe("자동화 띠 규칙 정리", () => {
  it("design.css에 .ds-admin-band--kit 규칙이 남지 않고, 관리자 띠 고대비 규칙은 그대로", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
    expect(css).not.toContain("ds-admin-band--kit");
    expect(css).toContain(".ds-main .ds-admin-band-kicker, .ds-main .ds-admin-band h1, .ds-main .ds-admin-band-lead { color: CanvasText; }");
  });
});
