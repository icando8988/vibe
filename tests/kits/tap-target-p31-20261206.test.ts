import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 작은 단추 3-1(2026-12-06, IT12master msg_94ebe46aeba7): 30px 미만 따로 선 링크·단추와 키트 휴대폰 메뉴 단추를 44px로.
 * 휴대폰 메뉴 줄(768 미만에만 보임) 단추·제목 링크는 max-md, 나머지는 max-sm(640 미만). 넓은 화면·글·색·동작은 키트 그대로.
 * 제외: 1px 파일 칸, 큰 label 안 라디오, 문장 속 링크(공용 API 키 설정 열기·AI 모델 설정·메뉴: 설정 …).
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const L = "max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]";

describe("휴대폰 메뉴 단추 44px(768 미만)", () => {
  it.each([
    ["src/components/kit-instagram/layout/Sidebar.tsx"],
    ["src/kits/threads/components/layout/Sidebar.tsx"],
    ["src/app/admin/automation/blog/_components/BlogSidebar.tsx"],
  ])("%s", (f) => {
    expect(src(f)).toContain('className="flex h-9 w-9 max-md:h-[44px] max-md:w-[44px] items-center justify-center rounded-lg border');
  });
  it("블로그 휴대폰 메뉴 줄 제목 링크", () => {
    expect(src("src/app/admin/automation/blog/_components/BlogSidebar.tsx")).toContain('<Link href="/" className="flex items-center gap-2 max-md:min-h-[44px]">');
  });
  it("메뉴 줄 높이는 그대로(h-14)", () => {
    expect(src("src/components/kit-instagram/layout/Sidebar.tsx")).toContain("fixed top-0 left-0 right-0 z-40 flex h-14");
    expect(src("src/kits/threads/components/layout/Sidebar.tsx")).toContain("sticky top-0 z-40 flex h-14");
    expect(src("src/app/admin/automation/blog/_components/BlogSidebar.tsx")).toContain('className="flex h-14 w-full items-center justify-between border-b border-slate-200 bg-white px-4 md:hidden sticky top-0 z-40"');
  });
});

describe("따로 선 링크·단추 44px(640 미만)", () => {
  it("링크", () => {
    expect(src("src/app/admin/automation/instagram/dashboard/page.tsx")).toContain(`text-xs text-pink-400 hover:text-pink-300 font-medium ${L}`);
    expect(src("src/components/kit-instagram/cardnews/CardnewsPostsSection.tsx")).toContain(`text-xs font-medium text-pink-400 hover:underline ${L}`);
    expect(src("src/app/admin/automation/threads/candidates/page.tsx")).toContain(`hover:text-neutral-200 hover:underline ${L}`);
    expect(src("src/app/admin/automation/blog/_components/info-page.tsx")).toContain(`hover:text-zinc-900 no-underline ${L}`);
    expect(src("src/app/admin/automation/blog/posts/[id]/page.tsx").split(`hover:text-zinc-900 no-underline ${L}`).length - 1).toBe(2);
    expect(src("src/app/admin/automation/instagram/cardnews/settings/page.tsx")).toContain(`mt-1 inline-block ${L} text-xs`);
  });
  it("매뉴얼 카드 제목·권장 메뉴 링크", () => {
    for (const f of ["src/app/admin/automation/threads/page.tsx", "src/app/admin/automation/threads/guide/page.tsx"]) {
      for (const c of ["amber", "blue", "purple", "emerald"]) expect(src(f)).toContain(`className="hover:text-${c}-400 transition-colors ${L}"`);
    }
    const g = src("src/app/admin/automation/blog/guide/page.tsx");
    for (const c of ["blue", "indigo", "violet", "emerald"]) expect(g).toContain(`className="underline hover:text-${c}-800 ${L}"`);
    expect(g).toContain(`underline font-semibold hover:text-white ${L}"`);
  });
  it("단추·칩", () => {
    expect(src("src/app/admin/automation/blog/write/ai-form/page.tsx")).toContain('className="px-2.5 py-1 max-sm:min-h-[44px] max-sm:px-3 rounded-lg bg-slate-50');
    expect(src("src/app/admin/automation/blog/_components/settings/ExtensionSettings.tsx")).toContain("px-2 py-1 max-sm:min-h-[44px] max-sm:px-3 text-[11px]");
  });
  it("639에서 줄어들던 링크·끌기 막대", () => {
    expect(src("src/app/admin/automation/instagram/cardnews/page.tsx")).toContain("font-medium flex items-center gap-1 max-sm:min-h-[44px]");
    expect(src("src/app/admin/automation/threads/page.tsx")).toContain(`className="text-xs text-amber-400 hover:underline font-medium ${L}"`);
    const f = src("src/app/admin/automation/blog/write/ai-form/page.tsx");
    expect(f).toContain("flex items-center gap-1 transition-colors max-sm:min-h-[44px]");
    expect(f).toContain('className="w-full accent-blue-600 cursor-pointer pt-2 max-sm:h-[44px]"');
  });
  it("문장 속 링크는 그대로", () => {
    expect(src("src/kits/threads/components/settings/MissingApiKeyNotice.tsx")).toContain('className="font-medium underline">');
    expect(src("src/app/admin/automation/threads/guide/page.tsx")).toContain('className="text-amber-400 font-bold underline hover:text-amber-300">AI 모델 설정</Link>');
  });
});
