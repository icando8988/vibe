import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/admin/distribution" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

const css = readFileSync("src/styles/design.css", "utf8");

describe("관리자 상단 메뉴 접기 경계", () => {
  it("1240px 이하에서 관리자 메뉴를 접는다", () => {
    const block = /@media \(max-width: (\d+)px\) \{\s*\.ds-header \.ds-nav\[aria-label="관리자 메뉴"\] \{ display: none; \}/.exec(css);
    expect(block?.[1]).toBe("1240");
    expect(css).toMatch(/\.ds-admin-menu-mobile \{ display: none; \}/);
  });

  it("데스크톱에서 링크와 로그아웃을 한 줄에 배치하고 긴 이메일을 줄여 표시한다", () => {
    expect(css).toMatch(/\.ds-nav\[aria-label="관리자 메뉴"\] \{[^}]*flex-wrap: nowrap;/);
    expect(css).toMatch(/\.ds-nav\[aria-label="관리자 메뉴"\] > :is\(a, form\) \{[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.ds-brand-caption > \[aria-hidden="true"\] \{[^}]*text-overflow: ellipsis;/);
  });

  it("데스크톱 관리자 메뉴의 이메일 줄바꿈 위치를 숨긴다", () => {
    expect(css).toContain('.ds-header .ds-nav[aria-label="관리자 메뉴"] .ds-brand-caption > [aria-hidden="true"] wbr { display: none; }');
  });
});

describe("접힌 메뉴는 화면이 바뀌면 닫힌다", () => {
  it("주소를 key로 써서 이동하면 새로 그려진다(닫힘), 처음 모양은 닫힌 details", async () => {
    const { AdminMobileMenu } = await import("@/components/admin/admin-menu-links");
    nav.pathname = "/admin/distribution";
    const a = AdminMobileMenu({ children: "x" }) as unknown as { key: string | null; type: string; props: { className: string; open?: boolean } };
    nav.pathname = "/admin/automation/threads";
    const b = AdminMobileMenu({ children: "x" }) as unknown as { key: string | null };
    expect(a.type).toBe("details");
    expect(a.props.className).toBe("ds-admin-menu-mobile");
    expect(a.props.open).toBeUndefined();
    expect(a.key).toBe("/admin/distribution");
    expect(b.key).toBe("/admin/automation/threads");
  });
});
