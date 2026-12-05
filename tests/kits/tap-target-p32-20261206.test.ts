import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 작은 단추 3-2(2026-12-06): 30~43px 반복 부품을 640 미만에서만 44px로.
 * 공용 Button·Input(인스타·쓰레드), 키 안내 단추(GuideLinkButton 넷), 키 등록 링크, 거르기 칩, 쪽 수 단추, 블로그 글쓰기 탭·입력칸, 인스타 고르기 칸.
 * 640 이상은 키트 원래 크기 그대로(max-sm: 덧붙임만).
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const H = "max-sm:min-h-[44px]";
const F = "max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]";

describe("공용 부품", () => {
  it.each([
    ["src/components/kit-instagram/ui/Button.tsx", `rounded-lg px-4 py-2 ${H} text-sm`],
    ["src/kits/threads/components/ui/Button.tsx", `rounded-lg px-4 py-2 ${H} text-sm`],
    ["src/components/kit-instagram/ui/Input.tsx", `px-3.5 py-2 ${H} text-sm`],
    ["src/kits/threads/components/ui/Input.tsx", `px-3 py-2 ${H} text-sm`],
    ["src/components/kit-instagram/cardnews/settings/GuideLinkButton.tsx", `px-3 py-1.5 ${H} text-xs`],
    ["src/components/kit-instagram/settings/GuideLinkButton.tsx", `px-3 py-1.5 ${H} text-xs`],
    ["src/kits/threads/components/settings/GuideLinkButton.tsx", `px-3 py-1.5 ${H} text-xs`],
    ["src/app/admin/automation/blog/_components/settings/GuideLinkButton.tsx", `px-3 py-1.5 ${H} text-xs`],
    ["src/components/kit-instagram/settings/ApiKeyRow.tsx", `px-3 py-1.5 ${F} text-xs font-semibold text-sky-400`],
  ])("%s", (f, s) => {
    expect(src(f)).toContain(s);
  });
});

describe("화면 안 반복", () => {
  it("거르기 칩·쪽 수 단추", () => {
    expect(src("src/app/admin/automation/instagram/posts/page.tsx")).toContain(`rounded-full px-3.5 py-1.5 ${F} text-xs`);
    expect(src("src/app/admin/automation/threads/posts/page.tsx")).toContain(`rounded-full px-3 py-1.5 ${F} text-xs`);
    expect(src("src/app/admin/automation/instagram/cardnews/plan/page.tsx")).toContain(`flex-1 rounded-lg py-1.5 ${H} text-sm`);
  });
  it("블로그 글쓰기 탭·입력칸 10곳", () => {
    const f = src("src/app/admin/automation/blog/write/ai-form/page.tsx");
    expect(f).toContain(`px-3 py-1.5 ${H} rounded-xl text-xs font-bold transition-all`);
    expect(f.split(`p-2.5 ${H} rounded-xl border border-slate-300 bg-white text-xs`).length - 1).toBe(10);
    expect(f).not.toMatch(/p-2\.5 rounded-xl border border-slate-300 bg-white text-xs/);
  });
  it("인스타 고르기 칸 2곳", () => {
    expect(src("src/components/kit-instagram/posts/PostForm.tsx").split(`border-[#2f3650] px-3 py-2 ${H} text-sm`).length - 1).toBe(2);
  });
});
