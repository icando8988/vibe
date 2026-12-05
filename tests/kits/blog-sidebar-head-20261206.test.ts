import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 블로그 왼쪽 메뉴 머리(2026-12-06 주인님 직접 지시): "위에 이미지 바가 있으니 블로그포스팅자동화 메뉴바 삭제하고
 * 하단의 확장프로그램 다운버튼을 그자리로 배치해". 확장 단추 모양(.nav-download)·주소·켜짐 조건은 그대로, 자리만 옮김.
 */
const s = readFileSync(join(process.cwd(), "src/app/admin/automation/blog/_components/BlogSidebar.tsx"), "utf8");
const nav = s.slice(s.indexOf("const navContent"), s.indexOf("return (\n    <>"));

describe("블로그 메뉴 머리", () => {
  it("메뉴 안 제목·버전·부제 줄 없음", () => {
    expect(nav).not.toContain("<span>✍️ {APP_TITLE}</span>");
    expect(nav).not.toContain("플로우 위저드 블로그 퍼블리싱");
    expect(nav).not.toContain("{APP_VERSION}\n            </span>");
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
