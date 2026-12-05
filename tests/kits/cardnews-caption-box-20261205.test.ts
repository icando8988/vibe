import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 카드뉴스 내보내기 '캡션 & 해시태그 AI 패키지' 상자를 끝까지 밝게(IT12master msg_c221258c4f51, A안).
 * 공용 Card는 어두운 바탕 #161922인데 이 상자는 원본 키트의 from-violet-50/30 to-white를 덮어
 * 위쪽에 어두운 바탕이 비쳤다(제목 gray-900 대비 약 2.6). violet-50 30%를 흰 바탕에 미리 섞은 불투명 색으로 바꾼다.
 */
const page = readFileSync("src/app/admin/automation/instagram/cardnews/export/page.tsx", "utf8");

const lum = (hex: string) => {
  const ch = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
};
const contrast = (a: string, b: string) => {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

describe("카드뉴스 캡션 상자 바탕", () => {
  it("상자 그라데이션은 불투명 #fcfbff → 흰색, 반투명 violet-50/30은 없다", () => {
    expect(page).toContain('<Card className="space-y-4 border-violet-200 bg-linear-to-b from-[#fcfbff] to-white">');
    expect(page).not.toContain("from-violet-50/30");
  });
  it("빈 상태 안내는 gray-500(gray-400 아님)", () => {
    expect(page).toContain('<div className="py-4 text-center text-xs text-gray-500">');
    expect(page).not.toContain('"py-4 text-center text-xs text-gray-400"');
  });
  it("#fcfbff는 violet-50(#f5f3ff) 30%를 흰 바탕에 섞은 색", () => {
    const mix = (i: number) => Math.round(255 + (parseInt("#f5f3ff".slice(i, i + 2), 16) - 255) * 0.3);
    expect([mix(1), mix(3), mix(5)]).toEqual([0xfc, 0xfb, 0xff]);
  });
  it("상자 안 글자 대비 4.5 이상(위 #fcfbff·아래 흰색, Tailwind v4 빌드 색)", () => {
    for (const bg of ["#fcfbff", "#ffffff"]) {
      for (const fg of ["#101828", "#364153", "#6a7282", "#7f22fe"]) {
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
