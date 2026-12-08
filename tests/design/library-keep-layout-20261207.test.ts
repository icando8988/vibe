import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 「자료실에 보관」 단추 좁은 칸 배치(Design 12-07): 쓰레드 그림 칸은 안쪽 84~184px까지 좁아진다. */
const css = readFileSync(join(process.cwd(), "src/components/library/KeepInLibrary.module.css"), "utf8");

describe("자료실에 보관 단추 배치", () => {
  it("단추·완료·오류 글은 낱말 단위 줄바꿈(keep-all), 단추 높이 44px 유지", () => {
    expect(css).toMatch(/\.btn \{[^}]*min-height: 44px[^}]*word-break: keep-all/);
    expect(css).toMatch(/\.error \{[^}]*word-break: keep-all/);
  });
  it("완료 글은 flex가 아닌 가운데 맞춘 한 덩어리(「보기」가 따로 떨어지지 않게)", () => {
    expect(css).toContain(".done { margin: 0; box-sizing: border-box; min-height: 44px; padding: 13px 2px; font-size: 13px; line-height: 1.3; text-align: center; word-break: keep-all;");
    expect(css).not.toMatch(/\.done \{[^}]*display: flex/);
  });
  it("칸이 100px 미만이면(쓰레드 768 폭) 글자·여백을 조금 줄인다", () => {
    expect(css).toContain(".wrap { display: grid; gap: 4px; container-type: inline-size; }");
    expect(css).toContain("@container (max-width: 100px) {\n  .btn { padding-inline: 4px; font-size: 12px; }");
  });
  it("블로그 도구줄(flex)에서는 칸 폭을 정해 준다(container-type이라 내용 폭이 0이 되어 단추가 54px로 겹침)", () => {
    const ed = readFileSync(join(process.cwd(), "src/app/admin/automation/blog/_components/RichTextEditor.tsx"), "utf8");
    expect(ed).toContain("<div className={selectedImageSrc ? 'w-[150px] shrink-0' : 'hidden'}>");
  });
});
