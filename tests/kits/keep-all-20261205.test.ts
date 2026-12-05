import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 키트 한국어 낱말 단위 줄바꿈 공용 규칙(IT12master msg_b42d7b56b767, Front 휴대폰 점검 2순위).
 * keep-all + break-word(anywhere 아님: 표 칸 최소 폭이 글자 하나로 줄어 한 글자씩 갈라짐), 특이도 0.
 */
const css = readFileSync("src/app/admin/automation/kit-shell.css", "utf8");
const RULE = ":where(.kit-blog, .kit-instagram, .kit-threads) {";

describe("키트 줄바꿈 공용 규칙", () => {
  it("세 키트 감싸개에만, 선택자 전체가 :where(특이도 0)", () => {
    expect(css).toContain(RULE);
  });
  it("keep-all + break-word, anywhere는 쓰지 않는다", () => {
    const at = css.indexOf(RULE);
    const body = css.slice(at + RULE.length, css.indexOf("}", at));
    expect(body).toContain("word-break: keep-all;");
    expect(body).toContain("overflow-wrap: break-word;");
    expect(body).not.toContain("anywhere");
  });
  it("앞선 꼬리말·링크·단추 규칙은 그대로", () => {
    expect(css).toContain("body:has(.kit-blog, .kit-instagram, .kit-threads) > .ds-footer {");
    expect(css).toContain(":where(.kit-blog, .kit-instagram, .kit-threads) a {");
    expect(css).toContain(':where(.kit-blog, .kit-instagram, .kit-threads) :where(button, input[type="button"], input[type="submit"], input[type="reset"]) {');
  });
  it("공용 틀이 이 파일을 불러온다", () => {
    expect(readFileSync("src/app/admin/automation/layout.tsx", "utf8")).toContain('import "./kit-shell.css";');
  });
});
