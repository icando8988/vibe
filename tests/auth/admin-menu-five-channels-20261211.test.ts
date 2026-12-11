import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/admin/distribution" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
const { AdminMenuLinks } = await import("@/components/admin/admin-menu-links");

/** 12-10 밤 다섯 채널 메뉴 최종(Codex-master msg_01b6a841c5de): 채널 칸 활성 표시와 허브 비활성 */
const current = (path: string) => {
  nav.pathname = path;
  const html = renderToStaticMarkup(createElement(AdminMenuLinks));
  return [...html.matchAll(/<a aria-current="page"[^>]* href="[^"]+">([^<]+)<\/a>/g)].map((m) => m[1]);
};

describe("다섯 채널 메뉴 활성 표시", () => {
  it.each([
    ["/admin/automation/threads/posts", "쓰레드"],
    ["/admin/automation/instagram", "인스타"],
    ["/admin/automation/blog/write", "네이버블로그"],
    ["/admin/automation/tistory", "티스토리"],
    ["/admin/automation/wp", "워드프레스"],
    ["/admin/automation/wp/posts/abc", "워드프레스"],
    ["/admin/automation/wp/connect", "워드프레스"],
  ])("%s → %s 한 칸만", (path, label) => {
    expect(current(path)).toEqual([label]);
  });

  it.each(["/admin/publish", "/admin/publish/new", "/admin/publish/settings", "/admin/publish/abc"])("발행 허브 %s에서는 어느 칸도 켜지지 않는다", (path) => {
    expect(current(path)).toEqual([]);
  });

  it("비슷한 앞글자 경로(/admin/automation/wpx)는 워드프레스로 켜지지 않는다", () => {
    expect(current("/admin/automation/wpx")).toEqual([]);
  });
});
