import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 키트 단추 초기화(IT12master msg_ac26c071d9b8) + 쓰레드 대비 2곳(msg_e1196aacb120).
 * 원본 키트 Tailwind preflight의 단추 부분을 키트 감싸개 안에서만, 특이도 0으로.
 */
const read = (p: string) => readFileSync(p, "utf8");
const css = read("src/app/admin/automation/kit-shell.css");

describe("키트 단추 초기화 규칙", () => {
  const rule = ':where(.kit-blog, .kit-instagram, .kit-threads) :where(button, input[type="button"], input[type="submit"], input[type="reset"]) {';
  it("키트 감싸개 안 단추만, 선택자 전체가 :where(특이도 0)", () => {
    expect(css).toContain(rule);
    const sels = css.split("\n").filter((l) => l.trim().endsWith("{"));
    for (const s of sels) expect(s).not.toMatch(/:is\(/);
  });
  it("원본 preflight 단추 값: 글꼴·글자색 상속, 투명 바탕, 테두리·모서리·안쪽 여백 0", () => {
    const body = css.slice(css.indexOf(rule) + rule.length, css.indexOf("}", css.indexOf(rule)));
    for (const d of ["font: inherit;", "color: inherit;", "background-color: transparent;", "border: 0 solid;", "border-radius: 0;", "padding: 0;"]) expect(body).toContain(d);
  });
  it("앞선 꼬리말 숨김·링크 규칙은 그대로", () => {
    expect(css).toContain("body:has(.kit-blog, .kit-instagram, .kit-threads) > .ds-footer {");
    expect(css).toContain(":where(.kit-blog, .kit-instagram, .kit-threads) a {");
  });
});

describe("쓰레드 대비 2곳", () => {
  it("글감 수집 '수집 없이 바로 글쓰기' 링크: 어두운 바탕 neutral-400, 올렸을 때 neutral-200", () => {
    const line = read("src/app/admin/automation/threads/candidates/page.tsx").split("\n").find((l) => l.includes('href="/admin/automation/threads/posts/new"')) ?? "";
    expect(line).toContain("text-neutral-400 hover:text-neutral-200");
    expect(line).not.toMatch(/text-neutral-600|hover:text-neutral-900/);
  });
  it("새 글 '최대 3개': 흰 카드 위 neutral-600", () => {
    const line = read("src/kits/threads/components/posts/PostForm.tsx").split("\n").find((l) => l.includes("최대 3개")) ?? "";
    expect(line).toContain("text-neutral-600");
    expect(line).not.toContain("text-neutral-400");
  });
});
