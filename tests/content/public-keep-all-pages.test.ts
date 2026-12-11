import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HowItWorksPage from "@/app/how-it-works/page";

// FRONT-PUBLIC-KEEPALL-STORIES-HOW(12-11 운영 점검): /stories·/how-it-works만 keepAll이 빠져
// 안내 상자 문장이 1440 폭에서도 "받지 않습|니다."처럼 낱말 가운데에서 끊겼다.
const src = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("공개 화면 낱말 단위 줄바꿈", () => {
  it("PageMain을 쓰는 공개 화면(/about·/stories·/how-it-works)은 모두 keepAll을 켠다", () => {
    for (const p of ["src/app/about/page.tsx", "src/app/stories/page.tsx", "src/app/how-it-works/page.tsx"]) {
      expect(src(p), p).toMatch(/<PageMain [^>]*\bkeepAll\b[^>]*>/);
    }
  });

  it("참여 안내 화면 본문이 ds-main--keep-all 안에 그려진다", () => {
    const html = renderToStaticMarkup(HowItWorksPage());
    expect(html).toMatch(/<main id="main-content"[^>]*class="ds-main ds-main--keep-all"/);
  });

  it("참여 안내의 가운뎃점은 앞 조각과 한 덩어리라 줄 첫머리에 오지 않는다", () => {
    const html = renderToStaticMarkup(HowItWorksPage());
    for (const piece of ["순서·", "기준·", "형식·", "가격·", "마감일·", "확인·", "제작·"]) {
      expect(html).toContain(`<span class="ds-nowrap">${piece}</span>`);
    }
    // 묶이지 않은 가운뎃점이 남지 않는다(글 순서·낭독은 그대로)
    expect(html.replace(/<span class="ds-nowrap">[^<]*·<\/span>/g, "")).not.toContain("·");
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("입금 순서·목표 기준·취소와 환불 규칙은");
    expect(text).toContain("책 상세에서 형식·가격·마감일·취소 조건을");
    expect(text).toContain("입금 확인·제작·배송 또는 전자책 받기");
  });
});
