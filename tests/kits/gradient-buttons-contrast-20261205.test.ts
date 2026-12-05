import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 키트 그라데이션 단추 흰 글자 대비 4.5 이상(IT12master msg_0a18accc5183).
 * 인스타 노을·분홍·카드뉴스, 쓰레드 주황. 같은 색 계열에서 4.5 미만 색만 짙게(purple-600은 5.5라 그대로).
 */
const read = (p: string) => readFileSync(p, "utf8");
const FILES = [
  "src/components/kit-instagram/ui/Button.tsx",
  "src/app/admin/automation/instagram/guide/page.tsx",
  "src/app/admin/automation/instagram/cardnews/settings/page.tsx",
  "src/components/kit-instagram/cardnews/studio/ui.tsx",
  "src/app/admin/automation/instagram/cardnews/guide/page.tsx",
  "src/components/kit-instagram/layout/Sidebar.tsx",
  "src/kits/threads/components/ui/Button.tsx",
  "src/app/admin/automation/threads/guide/page.tsx",
  "src/kits/threads/components/layout/Sidebar.tsx",
];
// 흰 글자와 같은 클래스 문자열 안의 불투명 그라데이션 색(투명도 /NN 붙은 장식·그림 글자 배지 제외)
const whiteGradientStops = (src: string) => {
  const out: string[] = [];
  for (const m of src.matchAll(/["`]([^"`]*bg-gradient-to-[a-z]+[^"`]*)["`]/g)) {
    const cls = m[1] ?? "";
    if (!/\btext-white\b/.test(cls)) continue;
    const stops = cls.match(/(?:hover:)?(?:from|via|to)-[a-z]+-\d+(?:\/\d+)?/g) ?? [];
    if (stops.some((s) => s.includes("/"))) continue;
    out.push(...stops);
  }
  return out;
};
// Tailwind v4 기본 색 흰 글자 대비(theme.css oklch → sRGB 계산값)
const WHITE_RATIO: Record<string, number> = {
  "pink-700": 5.89, "rose-700": 6.06, "purple-600": 5.53, "amber-700": 5.05, "amber-800": 7.13, "amber-900": 9.09,
};

describe("키트 그라데이션 단추: 흰 글자 대비 4.5 이상", () => {
  for (const f of FILES) {
    it(`${f.replace(/^src\//, "")} 흰 글자 그라데이션 색이 모두 4.5 이상`, () => {
      const stops = whiteGradientStops(read(f));
      expect(stops.length).toBeGreaterThan(0);
      for (const s of stops) {
        const color = s.replace(/^hover:/, "").replace(/^(from|via|to)-/, "");
        expect(WHITE_RATIO[color], `${f} ${s}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
  it("쓰레드 주황 단추는 올렸을 때 밝아지지 않고 한 단계 더 짙게", () => {
    for (const f of ["src/kits/threads/components/ui/Button.tsx", "src/app/admin/automation/threads/guide/page.tsx"]) {
      const s = read(f);
      expect(s).toContain("from-amber-700 to-amber-800");
      expect(s).toContain("hover:from-amber-800 hover:to-amber-900");
      expect(s).not.toMatch(/hover:from-amber-400|hover:to-amber-500/);
    }
  });
});

describe("인스타 노을 단추(.btn-3d-insta-sunset·.btn-3d) CSS", () => {
  const css = read("src/app/admin/automation/instagram/kit-instagram.css");
  it("기본 #c2185b→#c81e1e, 올렸을 때 #b0164f→#b91c1c, 옛 밝은 색 없음", () => {
    expect(css).toContain("background: linear-gradient(135deg, #c2185b 0%, #c81e1e 100%);");
    expect(css).toContain("background: linear-gradient(135deg, #b0164f 0%, #b91c1c 100%);");
    for (const old of ["#e1306c 0%, #fd1d1d", "#d82b67 0%, #ea1414"]) expect(css).not.toContain(old);
  });
});
