/**
 * 관리자 A안 사진 띠(Design DESIGN-ADMIN-THEME-A-ON-3BF8165C 3절, Claude-master msg_51d4cf872872·msg_3b15d41b2e36) 시험.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageMain } from "@/app/_components/page-main";
import { AdminPhotoBand } from "@/components/admin/admin-photo-band";
import { PHOTO_CREDITS, PHOTO_FILES } from "@/components/photo-credit";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("사진 띠 부품", () => {
  const html = renderToStaticMarkup(createElement(AdminPhotoBand, { kicker: "쓰레드 자동화", photo: "prep", position: "50% 60%", lead: "공개 주소나 RSS에서 글감을 모읍니다.", title: "글감 모으기" }));
  it("사양 마크업: section aria-labelledby=h1, 꾸밈 사진 alt 빈칸, webp 먼저, 크기·위치", () => {
    expect(html.startsWith('<section class="ds-admin-band" aria-labelledby="page-title"><picture><source srcSet="/images/home/home-prep-tent.webp" type="image/webp"/>')).toBe(true);
    expect(html).toContain('<img class="ds-admin-band-media" src="/images/home/home-prep-tent.jpg" alt="" width="1200" height="900" decoding="async" style="object-position:50% 60%"/>');
    expect(html).toContain('<div class="ds-container ds-admin-band-inner"><p class="ds-admin-band-kicker">쓰레드 자동화</p><h1 id="page-title">글감 모으기</h1><p class="ds-admin-band-lead">공개 주소나 RSS에서 글감을 모읍니다.</p>');
  });
  it("출처: 사양 문장 + 크기 조정, 가운뎃점 앞뒤 빈칸이 글 안에 있음(낭독에서 안 빠짐), 새 창 링크 둘", () => {
    const credit = html.match(/<p class="ds-admin-band-credit">(.*?)<\/p>/)?.[1] ?? "";
    expect(text(credit)).toBe("분위기 연출용 사진이며 이 프로젝트의 실제 여정이나 인물이 아닙니다 · 사진 JaredMcKenzie (Wikimedia Commons, 새 창에서 열림) · CC0 라이선스 (새 창에서 열림) · 크기 조정");
    expect(credit).toContain("</a> · <a ");
    // Design B1: 가운뎃점 앞 조각과 점을 묶어 점이 줄 맨 앞에 오지 않게
    expect(credit).toContain('인물이 <span class="ds-nowrap">아닙니다 ·</span> 사진 ');
    expect(credit.split('target="_blank" rel="noopener noreferrer"').length - 1).toBe(2);
    expect(credit).toContain(`href="${PHOTO_CREDITS.prep.source}"`);
  });
  it("금지: 단추·양식·wbr 없음", () => {
    expect(html).not.toMatch(/<button|<form|<wbr|<input/);
  });
  it("위치가 없으면 style 없음(CSS 기본값)", () => {
    const h = renderToStaticMarkup(createElement(AdminPhotoBand, { kicker: "콘텐츠 배포", photo: "hero", title: "대시보드" }));
    expect(h).not.toContain("style=");
    expect(h).not.toContain("ds-admin-band-lead");
    expect(h).toContain("CC BY-SA 2.0");
  });
  it("사진 파일 크기는 실제 파일과 같다", () => {
    expect([PHOTO_FILES.hero.width, PHOTO_FILES.hero.height, PHOTO_FILES.band.width, PHOTO_FILES.band.height, PHOTO_FILES.prep.width, PHOTO_FILES.prep.height]).toEqual([1080, 1080, 1920, 275, 1200, 900]);
  });
});

describe("PageMain 띠", () => {
  it("띠가 있으면 h1은 띠 하나뿐, 본문 eyebrow 없음", () => {
    const h = renderToStaticMarkup(PageMain({ title: "관리자 정보", eyebrow: "x", band: { kicker: "내 정보", photo: "prep" }, children: createElement("p", null, "본문") }));
    expect(h.split("<h1").length - 1).toBe(1);
    expect(h).toContain('<main id="main-content" tabindex="-1" class="ds-main"><section class="ds-admin-band"');
    expect(h).not.toContain("ds-eyebrow");
  });
  it("띠가 없으면 예전 마크업 그대로", () => {
    const h = renderToStaticMarkup(PageMain({ title: "로그인", eyebrow: "회원", children: createElement("p", null, "본문") }));
    expect(h).toBe('<main id="main-content" tabindex="-1" class="ds-main"><div class="ds-container ds-section app-prose"><p class="ds-eyebrow">회원</p><h1>로그인</h1><p>본문</p></div></main>');
  });
});

describe("상단 메뉴 첫 화면에만 띠", () => {
  it("콘텐츠 배포 대시보드는 C안 얇은 띠(카자흐스탄)를 다시 넘긴다(주인님 12-06)", () => {
    const dashboard = src("src/app/admin/distribution/page.tsx");
    expect(dashboard).toContain('band={{ kicker: "콘텐츠 배포", photo: "band", position: "50% 55%"');
    expect(dashboard).toContain('title="대시보드"');
  });
  it("사진 띠를 사용하는 첫 화면은 지정된 사진을 넘긴다", () => {
    expect(src("src/app/admin/automation/threads/threads-automation-view.tsx")).toContain('band={{ kicker: "쓰레드 자동화", photo: "prep", position: "50% 60%"');
    expect(src("src/app/admin/automation/preparing.tsx")).toContain('band={{ kicker: title, photo: "band", position: "50% 40%"');
    expect(src("src/app/admin/dev-docs/page.tsx")).toContain('band={{ kicker: "개발 문서", photo: "hero"');
    expect(src("src/app/admin/profile/page.tsx")).toContain('band={{ kicker: "내 정보", photo: "prep", position: "50% 60%" }}');
  });
  it("콘솔·개발 문서 하위 화면에는 띠가 없다", () => {
    const files = (readdirSync(join(process.cwd(), "src/app"), { recursive: true }) as string[])
      .map((f) => f.split("\\").join("/"))
      .filter((f) => /\.tsx?$/.test(f) && src(`src/app/${f}`).includes("band={{"))
      .map((f) => `src/app/${f}`)
      .sort();
    expect(files).toEqual([
      "src/app/admin/automation/preparing.tsx",
      "src/app/admin/automation/threads/threads-automation-view.tsx",
      "src/app/admin/dev-docs/page.tsx",
      "src/app/admin/distribution/page.tsx",
      "src/app/admin/profile/page.tsx",
    ]);
  });
  it("띠가 있으면 콘솔·개발 문서 틀은 머리 h1·설명을 그리지 않는다", () => {
    expect(src("src/components/distribution-console/console-shell.tsx")).toMatch(/\{band \? \(\s*actions \? <div className="dc-pagehead"><div className="dc-pagehead-actions">\{actions\}<\/div><\/div> : null\s*\) : \(/);
    expect(src("src/components/dev-docs/shell.tsx")).toMatch(/\{band \? null : \(\s*<header className="dc-pagehead">/);
  });
});

describe("출처 공용 모듈", () => {
  it("홈·로그인·띠가 같은 값을 쓴다(값을 따로 두지 않음)", () => {
    expect(src("src/components/project-home.tsx")).toContain("import { PHOTO_CREDITS, PhotoCredit } from './photo-credit';");
    expect(src("src/components/project-home.tsx")).not.toContain("const PHOTO_CREDITS");
    const login = src("src/app/login/page.tsx");
    expect(login).toContain("PHOTO_CREDITS.hero.source");
    expect(login).not.toContain("commons.wikimedia.org");
  });
});
