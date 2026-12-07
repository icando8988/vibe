import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 쓰레드 설정 화면 어두운 톤(주인님 12-07 "다른 페이지와 같이 배경색 톤을 맞추고 텍스트는 가독성 있게", 배정 msg_b0043c0a27ef). 색만 바꾸고 배치·글은 그대로. */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const page = src("src/app/admin/automation/threads/settings/page.tsx");
const parts = ["ApiKeyRow", "CopyAddress", "PhotoKeyCheckButton", "SchedulerModePicker", "ThreadsMetaAddressSummary"].map((n) => src(`src/kits/threads/components/settings/${n}.tsx`));

describe("쓰레드 설정 화면 = 다른 쓰레드 화면 톤", () => {
  it("밝은 바탕 덮어쓰기(#f0f4f9)를 없애고 레이아웃의 어두운 바탕(#171717)을 쓴다", () => {
    expect(src("src/app/admin/automation/threads/settings/settings.module.css")).not.toContain("#f0f4f9");
    expect(src("src/app/admin/automation/threads/layout.tsx")).toContain("bg-[#171717] text-neutral-100");
  });
  it("칸은 매뉴얼 화면과 같은 #1f1f1f 카드, 글자는 흰색·neutral 밝은 회색", () => {
    expect(page).toContain('const SECTION = "space-y-3 rounded-xl border border-neutral-800 border-l-4 bg-[#1f1f1f] p-4 sm:p-5";');
    expect(page).toContain('const NOTE = "text-sm text-neutral-300";');
    expect(src("src/app/admin/automation/threads/guide/page.tsx")).toContain("border-neutral-800 bg-[#1f1f1f]");
  });
  it("화면과 부품 어디에도 밝은 바탕·어두운 글자(slate·bg-white·-50 바탕)가 남지 않는다", () => {
    for (const s of [page, ...parts]) {
      expect(s).not.toMatch(/\bslate-\d|\bbg-white\b|\bbg-[a-z]+-50\b|text-(neutral|slate)-(6|7|8|9)00\b/);
    }
  });
  it("키 줄·입력칸은 어두운 바탕에 밝은 글자, 자리 표시 글은 neutral-400", () => {
    expect(parts[0]).toContain("border-neutral-700 bg-neutral-900/60 px-3 py-2.5");
    expect(parts[0]).toContain("bg-neutral-950 px-3 text-sm text-neutral-100 placeholder:text-neutral-400");
  });
});
