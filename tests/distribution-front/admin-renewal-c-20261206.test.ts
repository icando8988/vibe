import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 관리자 리뉴얼 C안(주인님 12-06 "C안으로 진행해"·"얇은 띠 다시 넣기") 1차: 대시보드 얇은 띠·하위 메뉴 노란 띠·구역 번호. */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("관리자 리뉴얼 C안 1차", () => {
  it("띠는 얇게: 넓은 화면 위아래 여백 1.5rem·.7rem, 제목 최대 1.9rem, 출처 간격 .6rem", () => {
    const css = src("src/styles/design.css");
    expect(css).toContain(".ds-admin-band-inner { padding-block: 1.5rem .7rem; }");
    expect(css).toContain("font-size: clamp(1.45rem, 2.6vw, 1.9rem)");
    expect(css).toContain("margin: .6rem 0 0 auto; padding: .1rem .5rem;");
    expect(css).toContain("  .ds-admin-band-inner { padding-block: 1.1rem .7rem; }");
    expect(css).not.toContain("padding-block: 2.2rem .8rem");
  });
  it("띠 글자 대비: 출처는 남색 바탕, 휴대폰 덮개 위쪽 .72", () => {
    const css = src("src/styles/design.css");
    expect(css).toContain("padding: .1rem .5rem; border-radius: 6px; background: rgba(7, 17, 31, .78);");
    expect(css).toContain("rgba(7, 17, 31, .84) 55%, rgba(7, 17, 31, .72) 100%)");
  });
  it("대시보드 휴대폰 폭 링크 44px", () => {
    expect(src("src/app/admin/distribution/overview.module.css")).toContain("@media (width < 40rem) {\n  .metric > a, .sectionHead > a { display: inline-flex; align-items: center; justify-self: start; min-height: 44px; }");
  });
  it("콘솔 화면 띠 안쪽 폭 = 콘솔 틀 폭(넓은 화면 1440·700 이하 100% - 1.5rem)", () => {
    const css = src("src/app/globals.css");
    expect(css).toContain(".dc-console .ds-admin-band-inner { width: min(1440px, calc(100% - 2rem)); }");
    expect(css).toContain("  .dc-console .ds-admin-band-inner { width: calc(100% - 1.5rem); }");
  });
  it("콘텐츠 배포 왼쪽 메뉴 카드 위에 노란 띠", () => {
    expect(src("src/app/globals.css")).toContain(".dc-console .dc-sidebar { border-top: 4px solid #ffcf5a; }");
  });
  it("대시보드 구역 번호 01·02·03은 낭독에서 빠진다(대체 글 빈칸)", () => {
    const css = src("src/app/admin/distribution/overview.module.css");
    expect(css).toContain('.sectionHead h2[id="dash-summary"]::before { content: "01" / ""; }');
    expect(css).toContain('.sectionHead h2[id="dash-channels"]::before { content: "02" / ""; }');
    expect(css).toContain('.sectionHead h2[id="dash-start"]::before { content: "03" / ""; }');
    const page = src("src/app/admin/distribution/page.tsx");
    for (const id of ["dash-summary", "dash-channels", "dash-start"]) expect(page).toContain(`<h2 id="${id}">`);
  });
});
