import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 주인님 결정(IT12master msg_92c797a646f3): 쓰레드 화면 중 어두운 바탕(#171717) 위에서 안 보이던 글자만 밝게(대비 4.5:1 이상).
 * 배치·기능·글은 원본 그대로, 흰 카드 안 글자·링크(a) 색은 그대로(링크는 Front 담당).
 */
const read = (p: string) => readFileSync(p, "utf8");
const T = "src/app/admin/automation/threads/";

describe("쓰레드 제목은 밝은 글자", () => {
  it.each([
    ["candidates/page.tsx", "게시글 주제 수집 및 분류</h1>"],
    ["candidates/page.tsx", "수집된 게시글 주제 ("],
    ["posts/page.tsx", "게시글 관리</h1>"],
    ["posts/new/page.tsx", "새 게시글 작성</h1>"],
    ["posts/[id]/page.tsx", "게시글 결과</h1>"],
    ["posts/[id]/edit/page.tsx", "게시글 수정</h1>"],
  ])("%s %s", (file, text) => {
    const line = read(T + file).split("\n").find((l) => l.includes(text)) ?? "";
    expect(line).toContain("text-neutral-100");
    expect(line).not.toContain("text-neutral-900");
  });
});

describe("어두운 바탕 위 안내·빈 목록 글", () => {
  it("글감 수집 안내 문장·대시보드 빈 예약 목록은 neutral-400", () => {
    expect(read(T + "candidates/page.tsx")).toContain('        <p className="text-sm text-neutral-400">\n');
    expect(read(T + "page.tsx")).toContain('<p className="p-4 text-xs text-neutral-400">예약된 게시글이 없습니다.</p>');
  });
});

describe("새 글·수정 폼(PostForm) 칸 이름·게시 방식", () => {
  const f = read("src/kits/threads/components/posts/PostForm.tsx");
  it("칸 이름 3개는 neutral-300", () => {
    for (const t of ["게시글 내용</label>", "이미지 & 캐러셀 (최대 20장, 한 장", "게시방식 결정</label>"]) {
      const line = f.split("\n").find((l) => l.includes(t)) ?? "";
      expect(line).toContain("text-neutral-300");
      expect(line).not.toContain("text-neutral-700");
    }
  });
  it("고르지 않은 게시 방식 단추 글은 neutral-300, 고른 단추는 흰 바탕(12-06 고른 상태 수정)", () => {
    expect(f).toContain(': "border-neutral-300 text-neutral-300"');
    expect(f).toContain('? "border-white bg-white text-neutral-900"');
  });
  it("어두운 바탕 위 경고 2곳(계정 없음·업로드 오류)은 red-400, 흰 카드 안 오류 글은 그대로", () => {
    expect(f).toContain('<p className="mt-2 text-xs text-red-400">');
    expect(f).toContain('{uploadError && <p className="mt-1 text-xs text-red-400" role="alert">{uploadError}</p>}');
    expect(f).toContain('{aiError && <p className="text-xs text-red-600">{aiError}</p>}');
    expect(f).toContain('{imageGenError && <p className="text-xs text-red-600">{imageGenError}</p>}');
  });
});
