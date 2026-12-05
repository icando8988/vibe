import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 블로그 초록 그라데이션 단추 흰 글자 대비 4.5 이상(IT12master msg_69193a00f51e).
 * 같은 초록 계열 세 단추: AI 글쓰기 큰 단추(.btn-3d-green), 메뉴 '확장 프로그램 받기'(.nav-download), 매뉴얼 내려받기(.guide-3d-download-btn).
 */
const css = readFileSync("src/app/admin/automation/blog/globals.css", "utf8");
const block = (sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i).toBeGreaterThan(0);
  return css.slice(i, css.indexOf("}", i));
};
const ch = (h: string, k: number) => { const c = parseInt(h.slice(k, k + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (h: string) => 0.2126 * ch(h, 1) + 0.7152 * ch(h, 3) + 0.0722 * ch(h, 5);
const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const stops = (b: string) => (b.match(/linear-gradient\([^)]*\)/)?.[0].match(/#[0-9a-f]{6}/gi) ?? []);

describe("블로그 초록 그라데이션 단추: 흰 글자 대비 4.5 이상", () => {
  for (const sel of [".kit-blog .btn-3d-green", ".kit-blog .nav-download", ".kit-blog .guide-3d-download-btn", ".kit-blog .nav-download:hover", ".kit-blog .guide-3d-download-btn:hover"]) {
    it(`${sel} 그라데이션 모든 색에서 흰 글자 4.5 이상`, () => {
      const s = stops(block(sel));
      expect(s.length).toBe(2);
      for (const c of s) expect(ratio("#ffffff", c)).toBeGreaterThanOrEqual(4.5);
    });
  }
  it("내려받기 단추 작은 글(#d1fae5)도 4.5 이상", () => {
    for (const c of stops(block(".kit-blog .guide-3d-download-btn"))) expect(ratio("#d1fae5", c)).toBeGreaterThanOrEqual(4.5);
  });
  it("옛 밝은 초록 그라데이션 값이 규칙에 남지 않는다", () => {
    const rules = css.split("\n").filter((l) => !l.trim().startsWith("/*")).join("\n");
    for (const old of ["#10b981 0%, #059669", "#08c963 0%", "#34d399 0%, #10b981", "#0bd46a 0%"]) expect(rules).not.toContain(old);
  });
});
