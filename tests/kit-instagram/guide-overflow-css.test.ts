/**
 * 인스타 안내 화면 두 곳 넘침 보완(Claude-IT12master msg_e7ea69308c09).
 * 키트 글·구조는 그대로 두고, 긴 메뉴 주소·FAQ 주소만 칸 안에서 줄바꿈하게 한 CSS 한 묶음을 지킨다.
 * 실제 넘침 0은 ego 6폭 측정으로 확인했다(보고서 FRONT-KIT-INSTA-GUIDE-OVERFLOW).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/admin/automation/instagram/kit-instagram.css", "utf8");
const GUIDE = "src/app/admin/automation/instagram/guide/page.tsx";
const CARDNEWS_GUIDE = "src/app/admin/automation/instagram/cardnews/guide/page.tsx";

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return tsxFiles(p);
    return p.endsWith(".tsx") ? [p.split("\\").join("/")] : [];
  });
}

describe("인스타 안내 화면 긴 주소 줄바꿈", () => {
  it("단계 카드 아래 메뉴 주소와 FAQ 속 주소에 overflow-wrap: anywhere를 준다", () => {
    expect(css).toMatch(
      /\.kit-instagram main \.mt-3\.pt-2\.border-t,\s*\.kit-instagram main p\.leading-relaxed > code \{\s*overflow-wrap: anywhere;\s*\}/,
    );
  });

  it("메뉴 주소 선택자(mt-3 pt-2 border-t)는 두 안내 화면에만 있다", () => {
    const files = [...tsxFiles("src/app/admin/automation/instagram"), ...tsxFiles("src/components/kit-instagram")];
    const users = files.filter((f) => readFileSync(f, "utf8").includes("mt-3 pt-2 border-t"));
    expect(users.sort()).toEqual([CARDNEWS_GUIDE, GUIDE].sort());
  });

  it("두 안내 화면의 글은 키트 그대로다(메뉴 주소 글 유지)", () => {
    const guide = readFileSync(GUIDE, "utf8");
    const cardnews = readFileSync(CARDNEWS_GUIDE, "utf8");
    expect(guide).toContain("메뉴: 게시글 관리 (`/admin/automation/instagram/posts`)");
    expect(cardnews).toContain("👉 메뉴: 기획 (`/admin/automation/instagram/cardnews/plan`)");
  });
});
