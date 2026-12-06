import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 작은 단추 3-3(2026-12-06): 화면마다 하나씩 남은 30~43px 단추·링크와 639폭에서만 낮아지던 것을 640 미만에서만 44px로.
 * 1·2·3-1·3-2차와 합친 파일별 'max-sm:min-h-[44px]' 개수로 고정(빠지거나 늘면 실패). 넓은 화면·글·색·동작은 키트 그대로.
 */
const count = (p: string) => readFileSync(join(process.cwd(), p), "utf8").split("max-sm:min-h-[44px]").length - 1;
const A = "src/app/admin/automation/";

describe("640 미만 44px 클래스 개수(누적)", () => {
  it.each([
    [A + "blog/_components/HomePage.tsx", 3],
    [A + "blog/_components/info-page.tsx", 2],
    [A + "blog/_components/settings/ExtensionConnectButton.tsx", 1],
    [A + "blog/_components/settings/ExtensionSettings.tsx", 4],
    [A + "blog/candidates/page.tsx", 1],
    [A + "blog/guide/page.tsx", 8],
    [A + "blog/settings/page.tsx", 1],
    [A + "blog/write/ai-form/page.tsx", 14],
    [A + "instagram/candidates/page.tsx", 1],
    [A + "instagram/cardnews/page.tsx", 2],
    [A + "instagram/dashboard/page.tsx", 4],
    [A + "instagram/guide/page.tsx", 2], // 12-06 사용법 화면 줄이기: 하단 홍보 띠 단추 둘 삭제, 머리 시작 단추에 44px
    [A + "threads/guide/page.tsx", 6],
    ["src/components/kit-instagram/candidates/CandidateCollector.tsx", 1],
    ["src/components/kit-instagram/cardnews/studio/ui.tsx", 2],
    ["src/kits/threads/components/candidates/CandidateCollector.tsx", 1],
    ["src/kits/threads/components/candidates/CategoryManager.tsx", 1],
  ])("%s = %i", (f, n) => {
    expect(count(f)).toBe(n);
  });

  it("세로 가운데 맞춤이 없던 inline-flex 링크 둘", () => {
    expect(readFileSync(join(process.cwd(), A + "blog/settings/page.tsx"), "utf8")).toContain("max-sm:min-h-[44px] max-sm:items-center inline-flex rounded-lg bg-zinc-900");
    expect(readFileSync(join(process.cwd(), A + "blog/_components/settings/ExtensionSettings.tsx"), "utf8")).toContain("max-sm:min-h-[44px] max-sm:items-center inline-flex rounded-lg bg-indigo-600");
  });
});
