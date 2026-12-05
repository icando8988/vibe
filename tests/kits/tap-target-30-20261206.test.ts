import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 키트 안 30px 미만 단추 — 좁은 화면(640px 미만)에서만 누르는 높이 44px
 * (2026-12-06 주인님 '순서대로 진행해', IT12master msg_38f219473518, Front 휴대폰 점검 4순위 목록).
 * 키트 rem이 18px라 min-h-11(2.75rem)은 49.5px가 되므로 min-h-[44px]로 정확히 44px. 넓은 화면은 원래 크기 그대로.
 */
const read = (p: string) => readFileSync(p, "utf8");
const CASES: [string, string][] = [
  ["src/components/kit-instagram/settings/CopyAddress.tsx", "shrink-0 rounded-md border px-2 py-1 text-[11px] max-sm:min-h-[44px] max-sm:px-3"],
  ["src/kits/threads/components/settings/CopyAddress.tsx", "shrink-0 rounded-md border px-2 py-1 text-[11px] max-sm:min-h-[44px] max-sm:px-3"],
  ["src/app/admin/automation/instagram/dashboard/page.tsx", "shrink-0 inline-flex items-center rounded-lg bg-amber-500/20 border border-amber-500/40 px-3 py-1 max-sm:min-h-[44px] font-bold"],
  ["src/components/kit-instagram/weekChart/InstaWeekPosts.tsx", "flex w-full max-sm:min-h-[44px] items-center justify-between gap-2 text-left text-sm font-bold"],
  ["src/components/kit-instagram/posts/PostForm.tsx", "rounded-full border border-[#262c3d] bg-[#0d0f17] px-2.5 py-1 max-sm:min-h-[44px] max-sm:px-3.5 text-xs"],
  ["src/kits/threads/components/posts/PostForm.tsx", "rounded-full border border-neutral-200 bg-white px-2.5 py-1 max-sm:min-h-[44px] max-sm:px-3.5 text-xs"],
];

describe("키트 30px 미만 단추 좁은 화면 44px", () => {
  for (const [file, cls] of CASES) {
    it(file, () => {
      const src = read(file);
      expect(src).toContain(cls);
      expect(src).not.toContain("max-sm:min-h-11");
    });
  }
  it("넓은 화면 크기(py-1)는 그대로 남는다(원래 py가 없는 접기 단추는 제외)", () => {
    for (const [file, cls] of CASES) if (!file.endsWith("InstaWeekPosts.tsx")) expect(cls).toContain(" py-1 ");
  });
});
