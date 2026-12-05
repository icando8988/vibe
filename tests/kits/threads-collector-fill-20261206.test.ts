import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 쓰레드 게시글 주제 수집 화면 단추 바탕 채우기(2026-12-06 주인님 직접 지시 "글씨 잘보이게 버튼배경색 채워").
 * 흰 카드 위 '글감 수집'(primary=흰 바탕)·안 고른 방식 단추(neutral-100)·카테고리 단추(indigo-50)를 짙은 바탕으로.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const C = "src/kits/threads/components/candidates/CandidateCollector.tsx";

describe("쓰레드 수집 화면 단추 바탕", () => {
  it("Button에 dark 종류(짙은 바탕·흰 글자, 꺼짐도 읽힘)", () => {
    const s = src("src/kits/threads/components/ui/Button.tsx");
    expect(s).toContain('| "amber" | "dark";');
    expect(s).toContain('dark: "bg-neutral-900 text-white font-semibold hover:bg-neutral-700 disabled:bg-neutral-300 disabled:text-neutral-700 shadow-sm"');
    expect(s).toContain('function Button({ variant = "primary"');
  });
  it("글감 수집 세 곳·NewsBlur 계정 연결 모두 dark", () => {
    const s = src(C);
    expect(s.split('variant="dark"').length - 1).toBe(4);
    expect(s).not.toMatch(/<Button type="submit" disabled=/);
  });
  it("안 고른 방식 단추는 neutral-200 바탕·neutral-800 글자, 고른 단추는 그대로", () => {
    const s = src(C);
    expect(s).toContain(': "bg-neutral-200 text-neutral-800 hover:bg-neutral-300"');
    expect(s).toContain('? "bg-neutral-900 text-white"');
  });
  it("카테고리 추가·수정·삭제 단추는 indigo-600 바탕·흰 글자", () => {
    expect(src("src/kits/threads/components/candidates/CategoryManager.tsx")).toContain("bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700");
  });
});
