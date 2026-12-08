import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN-KIT-PHONE-OVERFLOW-TWO(12-09, 주인님 "2번 고치기"): 폭 320에서 입력칸(flex-1)이 기본 폭 밑으로 줄지 못해
 * 옆 단추를 화면 밖으로 밀던 세 줄. 인스타 카드뉴스 설정 줄이 문서를 넓혀 고정 머리줄 메뉴 단추까지 밖으로 밀렸다.
 * 입력칸은 5em까지 줄어들 수 있게(min-w-[5em]: 360 이상에서는 실제 폭 그대로), 그보다 모자라면 단추가 아랫줄로(flex-wrap). nowrap은 쓰지 않는다.
 * "키트 그대로"(12-04)의 예외는 이 세 줄뿐이다.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const INPUT = "min-w-[5em] flex-1";

describe("키트 휴대폰 폭 넘침 두 곳", () => {
  it("인스타 카드뉴스 설정 API 키 줄", () => {
    const s = read("src/app/admin/automation/instagram/cardnews/settings/page.tsx");
    expect(s).toContain('<div className="flex flex-wrap gap-2">\n          <input\n            type="password"');
    expect(s).toContain(`className="${INPUT} rounded-xl border border-[#262c3d] bg-[#0d0f17] px-3.5`);
  });

  it("블로그 글쓰기 키워드 줄", () => {
    const s = read("src/app/admin/automation/blog/write/ai-form/page.tsx");
    expect(s).toContain(`className="${INPUT} p-2.5 max-sm:min-h-[44px] rounded-xl border border-slate-300`);
    expect(s).toMatch(/<div className="flex flex-wrap gap-2">\s*<input\s+type="text"\s+value=\{keywordInput\}/);
  });

  it("블로그 설정 토큰 이름 줄", () => {
    const s = read("src/app/admin/automation/blog/_components/settings/ExtensionSettings.tsx");
    expect(s).toContain(`className="max-sm:min-h-[44px] ${INPUT} rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900"`);
    expect(s).toMatch(/<div className="flex flex-wrap gap-2">\s*<input[^>]*\n?[^>]*value=\{label\}/);
  });

  it("인스타 휴대폰 머리줄은 손대지 않음", () => {
    const s = read("src/components/kit-instagram/layout/Sidebar.tsx");
    expect(s).toContain('<header className="fixed top-0 left-0 right-0 z-40 flex h-14 items-center justify-between');
  });
});
