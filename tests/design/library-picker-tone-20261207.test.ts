import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 자료실 고르기 어두운 톤(Design 12-07): 어두운 키트(인스타·카드뉴스)에서만 옆 「무료 사진」 단추와 같은 색·폭. 키트 파일은 그대로. */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("자료실 고르기 키트별 톤", () => {
  it("인스타 피드·카드뉴스만 dark(쓰레드는 옆 단추도 흰색, 블로그는 흰 편집기)", () => {
    const c = src("src/components/library/LibraryPicker.tsx");
    expect(c).toContain('const dark = theme ? theme === "dark" : target === "insta" || target === "cardnews" || target === "doc";'); // 묶음 C: 카드뉴스 문구 화면의 문서 고르기도 어둡게, C 2단계: 쓰레드(흰 화면)는 theme="light"(Backend 12-07)
    expect(c).toContain('className={dark ? `${styles.open} ${styles.openDark}${doc ? "" : ` ${styles.openWide}`}` : styles.open}');
    expect(c).toContain("className={dark ? `${styles.dialog} ${styles.dark}` : styles.dialog}");
  });
  it("dark 꾸밈은 키트 BTN_GHOST 색(#161922·#262c3d·#cbd5e1)과 같고 창도 어둡게", () => {
    const css = src("src/components/library/LibraryPicker.module.css");
    expect(css).toContain(".openDark { justify-content: center; border-color: #262c3d; background: #161922; color: #cbd5e1;");
    expect(css).toContain(".openWide { width: 100%; }");
    expect(css).toContain(".dark { border-color: #262c3d; background: #161922; color: #e2e8f0; }");
    expect(src("src/components/kit-instagram/cardnews/studio/ui.tsx")).toContain("border border-[#262c3d] bg-[#161922] px-4 py-2.5 text-sm font-bold text-slate-300");
  });
});
