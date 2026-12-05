import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const DARK_HEADING = /<h[1-4] className="[^"]*text-(gray|neutral|slate|zinc)-(800|900)[^"]*"/;

describe("휴대폰 점검 1순위: 어두운 바탕 위 제목 = 밝은 글자", () => {
  it("인스타 수집 주제 제목은 쓰레드 같은 제목과 같은 밝은 글자", () => {
    const insta = read("src/app/admin/automation/instagram/candidates/page.tsx");
    const threads = read("src/app/admin/automation/threads/candidates/page.tsx");
    expect(insta).toContain('<h2 className="mb-3 text-lg font-medium text-neutral-100">수집된 게시글 주제</h2>');
    expect(threads).toMatch(/<h2 className="mb-3 text-lg font-medium text-neutral-100">수집된 게시글 주제/);
  });

  it("카드뉴스 Card 바탕은 어두운 색이다(전제)", () => {
    const ui = read("src/components/kit-instagram/cardnews/studio/ui.tsx");
    expect(ui).toMatch(/export function Card[^]*bg-\[#161922\]/);
  });

  it("어두운 Card만 쓰는 기획·디자인·내 템플릿에 짙은 제목이 없다", () => {
    for (const f of [
      "src/app/admin/automation/instagram/cardnews/plan/page.tsx",
      "src/app/admin/automation/instagram/cardnews/design/page.tsx",
      "src/components/kit-instagram/cardnews/studio/TemplateBox.tsx",
    ]) {
      expect(read(f), f).not.toMatch(DARK_HEADING);
    }
    expect(read("src/app/admin/automation/instagram/cardnews/plan/page.tsx")).toContain('text-slate-100">문구를 쓸 AI</h2>');
    expect((read("src/app/admin/automation/instagram/cardnews/design/page.tsx").match(/<h2 className="text-sm font-bold text-slate-100">/g) ?? []).length).toBe(5);
  });

  it("내보내기 이미지 다운로드 제목도 밝은 글자", () => {
    expect(read("src/app/admin/automation/instagram/cardnews/export/page.tsx")).toContain('<h3 className="text-xs font-bold text-slate-100">카드뉴스 이미지 파일 다운로드</h3>');
  });
});

describe("휴대폰 점검 1순위: 쓰레드 새 글 이미지 모델 선택 상자", () => {
  it("긴 선택지여도 화면 폭 안으로 줄어든다(min-w-0 max-w-full)", () => {
    const src = read("src/kits/threads/components/posts/PostForm.tsx");
    expect(src).toMatch(/onChange=\{\(e\) => setImageModel\(e\.target\.value as typeof imageModel\)\}\s+className="min-w-0 max-w-full rounded-lg/);
  });
});
