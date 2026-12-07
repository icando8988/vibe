import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 쓰레드 첫 화면 = 키트 원본 대시보드(IT12master msg_7c431bd94cc3, 주인님 지적 '이 페이지 아니잖아').
 * 원본 Threads_Auto_Posting_Kit_v1.04: 루트→/dashboard, Sidebar OVERVIEW_ITEM = 🏠 대시보드,
 * 메뉴는 대시보드·게시글 주제 수집·게시글 관리·API키등록·플랫폼연동·연동 & 사용 매뉴얼(12-07 주인님 지시로 두 칸 순서 바꿈).
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("쓰레드 첫 화면", () => {
  it("/admin/automation/threads는 키트 대시보드를 그린다(예전 글감 모으기 화면 아님)", () => {
    const page = read("src/app/admin/automation/threads/page.tsx");
    expect(page).toContain('<h1 className="text-2xl font-bold text-white tracking-tight">대시보드</h1>');
    expect(page).toContain("Threads 포스팅 자동화 4단계 사용 가이드");
    expect(page).toContain('.from("threads_posts")');
    expect(page).not.toContain("ThreadsAutomationView");
    expect(page).not.toContain("collectTopicsAction");
  });
  it("옛 /overview 주소는 첫 화면으로 넘긴다", () => {
    const ov = read("src/app/admin/automation/threads/overview/page.tsx");
    expect(ov).toContain('redirect("/admin/automation/threads")');
    expect(ov).not.toContain("threads_posts");
  });
});

describe("쓰레드 사이드바 = 원본 메뉴", () => {
  const side = read("src/kits/threads/components/layout/Sidebar.tsx");
  it("첫 줄은 🏠 대시보드(첫 주소), 글감 모으기 줄 없음", () => {
    expect(side).toContain('const OVERVIEW_ITEM = { href: "/admin/automation/threads", icon: "🏠", label: "대시보드" };');
    expect(side).not.toContain("글감 모으기");
    expect(side).not.toContain("/admin/automation/threads/overview");
  });
  it("메뉴 순서·아이콘·글은 원본 그대로(주소만 사이트용)", () => {
    const order = [
      'href: "/admin/automation/threads", icon: "🏠", label: "대시보드"',
      'href: "/admin/automation/threads/candidates"',
      'icon: "🔍"',
      'label: "게시글 주제 수집"',
      'href: "/admin/automation/threads/posts"',
      'label: "게시글 관리"',
      '{ href: "/admin/automation/threads/settings", icon: "🔑", label: "API키등록·플랫폼연동" }', // 12-07 주인님: 매뉴얼 위로
      '{ href: "/admin/automation/threads/guide", icon: "📖", label: "연동 & 사용 매뉴얼" }',
    ];
    let at = -1;
    for (const part of order) {
      const next = side.indexOf(part, at + 1);
      expect(next, part).toBeGreaterThan(at);
      at = next;
    }
    const utility = side.slice(side.indexOf("const UTILITY_ITEMS"), side.indexOf("export function Sidebar"));
    expect(utility.match(/href:/g)).toHaveLength(2);
  });
  it("대시보드 강조는 주소가 같을 때만(하위 화면마다 켜지지 않게)", () => {
    expect(side.match(/pathname === OVERVIEW_ITEM\.href/g)).toHaveLength(2);
    expect(side).not.toContain("pathname?.startsWith(OVERVIEW_ITEM.href)");
  });
});
