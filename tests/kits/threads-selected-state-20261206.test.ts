import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 쓰레드 고른 상태(2026-12-06, 주인님 '순서대로 진행해' 2번, IT12master msg_90c1e34052af):
 * 어두운 바탕(#171717) 위에서 고른 단추가 bg-neutral-900(바탕과 같은 색)이라 안 보이고 안 고른 쪽만 밝게 보이던 것을
 * 고른 쪽을 흰 바탕+검은 글자로. 색·테두리 클래스만, 구조·글·동작 그대로. 후보 모으기 방식(흰 바탕 위)은 그대로.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("쓰레드 고른 상태", () => {
  it("새 글 게시 방식: 고른 쪽 흰 바탕, 숨은 라디오 checked 유지", () => {
    const s = src("src/kits/threads/components/posts/PostForm.tsx");
    expect(s).toContain('? "border-white bg-white text-neutral-900"\n                  : "border-neutral-300 text-neutral-300"');
    expect(s).not.toContain("border-neutral-900 bg-neutral-900 text-white");
    expect(s).toContain("checked={publishMode === option.value}");
  });
  it("게시글 거르기 칩: 고른 칩 흰 바탕+바깥 고리", () => {
    const s = src("src/app/admin/automation/threads/posts/page.tsx");
    expect(s).toContain('? "bg-white text-neutral-900 ring-2 ring-white ring-offset-2 ring-offset-neutral-900"\n                : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"');
  });
  it("후보 모으기 방식(흰 바탕)은 키트 그대로", () => {
    expect(src("src/kits/threads/components/candidates/CandidateCollector.tsx")).toContain('? "bg-neutral-900 text-white"');
  });
});
