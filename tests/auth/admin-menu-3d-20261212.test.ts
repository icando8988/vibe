/**
 * 관리자 상단 5채널 3D 단추·'홈화면관리'·1440 한 줄(주인님 지시 12-12, AGY DESIGN-ADMIN-5CH-3D-BUTTONS-20261212·msg_712bb97623a3, Codex-master msg_e23cfac06d34).
 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/admin/automation/tistory" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import { ADMIN_MENU, AdminMenuLinks } from "@/components/admin/admin-menu-links";

const css = readFileSync("src/styles/design.css", "utf8");
const html = () => renderToStaticMarkup(createElement(AdminMenuLinks));

describe("다섯 채널 3D 단추", () => {
  it("다섯 채널만 '발행 채널' 묶음 안 3D 단추(data-ch), 나머지는 글자 링크", () => {
    nav.pathname = "/admin/distribution";
    const h = html();
    const group = /<span role="group" aria-label="발행 채널" class="ds-admin-ch-group">(.*?)<\/span>/.exec(h)?.[1] ?? "";
    const inGroup = [...group.matchAll(/class="ds-admin-ch-btn" data-ch="([^"]+)" href="([^"]+)">([^<]+)<\/a>/g)].map((m) => `${m[3]}:${m[1]}:${m[2]}`);
    expect(inGroup).toEqual([
      "쓰레드:threads:/admin/automation/threads",
      "인스타:instagram:/admin/automation/instagram",
      "네이버블로그:naver:/admin/automation/blog",
      "티스토리:tistory:/admin/automation/tistory",
      "워드프레스:wordpress:/admin/automation/wp",
    ]);
    expect((h.match(/ds-admin-ch-btn/g) ?? []).length).toBe(5);
    expect((h.match(/role="group"/g) ?? []).length).toBe(1);
    const outside = h.replace(group, "");
    for (const label of ["콘텐츠 배포", "홈화면관리", "최신콘텐츠", "훈련 기록", "참여·입금", "자료실", "개발 문서", "내 정보"]) expect(outside).toMatch(new RegExp(`<a href="[^"]+">${label}</a>|<a aria-current="page" href="[^"]+">${label}</a>`));
  });

  it("지금 채널 단추에 aria-current, '홈 화면'은 '홈화면관리'로", () => {
    nav.pathname = "/admin/automation/tistory";
    expect(html()).toContain('<a aria-current="page" class="ds-admin-ch-btn" data-ch="tistory" href="/admin/automation/tistory">티스토리</a>');
    expect(ADMIN_MENU.map((m) => m.label)).not.toContain("홈 화면");
    expect(ADMIN_MENU.find((m) => m.href === "/admin/home-content")?.label).toBe("홈화면관리");
  });

  it("CSS: 채널별 윗선 색, 현재 금색, 움직임 줄이기·강제 색상, 접힌 메뉴 44px", () => {
    for (const [ch, c] of [["threads", "#e2e8f0"], ["instagram", "#f472b6"], ["naver", "#34d399"], ["tistory", "#fb923c"], ["wordpress", "#60a5fa"]]) expect(css).toContain(`.ds-admin-ch-btn[data-ch="${ch}"] { --ch-accent: ${c}; }`);
    expect(css).toMatch(/a\.ds-admin-ch-btn\[aria-current="page"\] \{ background: linear-gradient\(180deg, #f7e3a3 0%, #d4af37 100%\); color: #0b1526;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.ds-header--admin a\.ds-admin-ch-btn \{ transition: none; \}/);
    expect(css).toMatch(/@media \(forced-colors: active\) \{\n {2}\.ds-header--admin :is\(\.ds-nav, \.ds-admin-menu-mobile nav\) a\.ds-admin-ch-btn \{ background: ButtonFace; color: ButtonText; border: 1px solid ButtonText; box-shadow: none;/);
    expect(css).toContain(".ds-header--admin .ds-admin-menu-mobile nav a.ds-admin-ch-btn { min-height: 44px; white-space: normal; }");
    expect(css).toContain('.ds-header .ds-nav[aria-label="관리자 메뉴"] .ds-brand-caption { flex: none; width: 5.6rem; max-width: 5.6rem; }');
  });
});
