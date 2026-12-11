import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/admin/distribution" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

const css = readFileSync("src/styles/design.css", "utf8");

describe("관리자 상단 메뉴 접기 경계", () => {
  it("관리자 머리줄 폭이 78.6em 이하이거나 메뉴 줄 폭 75.5em이 1440px 상한을 넘으면 접는다", () => {
    expect(css).toContain(".ds-header--admin { container: admin-header / inline-size; }");
    const block = /@container admin-header \(max-width: ([\d.]+)em\) or \(max-width: calc\(max\(0px, ([\d.]+)em - 1440px\) \* 10000\)\) \{\s*\.ds-header \.ds-nav\[aria-label="관리자 메뉴"\] \{ display: none; \}/.exec(css);
    expect(block?.[1]).toBe("78.6");
    expect(block?.[2]).toBe("75.5");
    expect(Math.round(Number(block?.[1]) * 18)).toBe(1415);
    expect(Number(block?.[2]) * 18).toBeLessThan(1440);
    expect(css).toContain(".ds-header--admin .ds-header-inner { width: min(1440px, calc(100% - 3rem)); column-gap: 1.25rem; }");
    expect(css).not.toMatch(/@media \(max-width: 1240px\)/);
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
