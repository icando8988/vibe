import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 블로그 왼쪽 메뉴 머리(2026-12-06 주인님 직접 지시): "위에 이미지 바가 있으니 블로그포스팅자동화 메뉴바 삭제하고
 * 하단의 확장프로그램 다운버튼을 그자리로 배치해". 확장 단추 모양(.nav-download)·주소·켜짐 조건은 그대로, 자리만 옮김.
 * 같은 날 위 사진 띠를 빼면서("쓰레드,인스타 자동화 처럼 다시 레이아웃 구성 맞춰") 이름·버전·설명 머리를 되살리고,
 * 확장 단추는 그 바로 아래(대시보드 메뉴 위)에 둔다. 메뉴는 쓰레드·인스타처럼 넓은 화면에서 화면 높이로 고정.
 */
const s = readFileSync(join(process.cwd(), "src/app/admin/automation/blog/_components/BlogSidebar.tsx"), "utf8");
const nav = s.slice(s.indexOf("const navContent"), s.indexOf("return (\n    <>"));

describe("블로그 메뉴 머리", () => {
  it("메뉴 맨 위에 이름·버전·설명 머리가 있다(쓰레드·인스타와 같은 구성)", () => {
    expect(nav.split("<span>✍️ {APP_TITLE}</span>").length - 1).toBe(1);
    expect(nav).toContain("플로우 위저드 블로그 퍼블리싱");
    expect(nav.indexOf("data-blog-brand")).toBeLessThan(nav.indexOf('className="nav-download"'));
  });
  it("넓은 화면 메뉴는 쓰레드처럼 화면 높이로 고정", () => {
    expect(s).toContain('<aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:justify-between border-r border-slate-200 bg-white p-5 overflow-y-auto">');
    expect(s).not.toContain("self-stretch h-full");
  });
  it("확장 프로그램 받기 단추는 하나, 대시보드 메뉴보다 위", () => {
    expect(nav.split('className="nav-download"').length - 1).toBe(1);
    expect(nav.indexOf('className="nav-download"')).toBeLessThan(nav.indexOf("{/* 네비게이션 */}"));
    expect(nav).toContain('{EXTENSION_ENABLED && <a\n            className="nav-download"\n            href="/downloads/ai-auto-blog-extension-latest.zip"');
  });
  it("설정 및 매뉴얼 묶음과 휴대폰 위쪽 줄 제목은 그대로", () => {
    expect(nav).toContain("설정 및 매뉴얼");
    expect(s).toContain('<span className="text-sm font-bold text-slate-900">{APP_TITLE}</span>');
  });
});
