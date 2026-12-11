import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// NAVER-AIFORM-TEXT200(12-11): AI 맞춤 글쓰기 화면 세 머리 줄이 320 폭·글자 200%에서 416px까지 넘쳤다.
// 칸 폭을 글자 단위(em)로 재는 container query로 넘칠 때만 줄바꿈한다(보통 크기 배치 그대로).
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const page = read("src/app/admin/automation/blog/write/ai-form/page.tsx");
const css = read("src/app/admin/automation/blog/globals.css");
const block = (head: string) => {
  const i = css.indexOf(head);
  expect(i, head).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("\n}\n", i));
};

describe("네이버 AI 맞춤 글쓰기 글자 200% 머리 줄", () => {
  it("세 머리 줄과 두 바깥 칸에 영역 이름 클래스가 붙어 있다(키트 원래 클래스는 그대로)", () => {
    expect(page).toContain('<header className="ai-form-head bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs">');
    expect(page).toContain('<div className="ai-form-topbar max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">');
    expect(page).toContain('<div className="ai-form-intro space-y-1.5 border-b border-slate-100 pb-5">');
    expect(page).toContain('<div className="ai-form-titlebar flex items-center justify-between">');
    expect(page).toContain('<div className="ai-form-modebar flex items-center justify-between">');
  });

  it("바깥 칸이 이름 붙은 inline-size 컨테이너다", () => {
    expect(css).toMatch(/\.kit-blog \.ai-form-head \{\s*container: ai-form-head \/ inline-size;\s*\}/);
    expect(css).toMatch(/\.kit-blog \.ai-form-intro \{\s*container: ai-form-intro \/ inline-size;\s*\}/);
  });

  it("머리줄은 14em 미만에서만 고정 높이를 풀고 줄바꿈한다(최소 높이 3.5rem 유지)", () => {
    const b = block("@container ai-form-head (width < 14em) {");
    expect(b).toMatch(/\.kit-blog \.ai-form-topbar \{[^}]*height: auto;[^}]*min-height: 3\.5rem;[^}]*flex-wrap: wrap;/);
    expect(b).toMatch(/\.kit-blog \.ai-form-topbar > div \{[^}]*flex-wrap: wrap;[^}]*min-width: 0;/);
  });

  it("제목 줄과 게시 방식 머리 줄은 5.5em 미만에서만 줄바꿈한다", () => {
    const b = block("@container ai-form-intro (width < 5.5em) {");
    expect(b).toMatch(/\.kit-blog :is\(\.ai-form-titlebar, \.ai-form-modebar\) \{[^}]*flex-wrap: wrap;/);
    expect(b).toMatch(/\.kit-blog :is\(\.ai-form-titlebar h1, \.ai-form-modebar label\) \{[^}]*flex-wrap: wrap;[^}]*min-width: 0;/);
  });

  it("넘침을 고치려고 화면 폭 미디어 조건으로 바꾸지 않는다(390 보통 크기 배치가 바뀜)", () => {
    expect(css).not.toMatch(/@media[^{]*\{\s*\.kit-blog \.ai-form-topbar/);
  });
});
