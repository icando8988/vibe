import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  signInWithPassword: vi.fn(),
  getUser: vi.fn(),
  usePathname: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error("redirect:" + href); },
  usePathname: mocks.usePathname,
}));
vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/viewer")>()),
  getViewer: mocks.getViewer,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { signInWithPassword: mocks.signInWithPassword, getUser: mocks.getUser } }),
}));

const { signInWithPassword } = await import("@/app/login/actions");
const { default: AdminLayout } = await import("@/app/admin/layout");
const { SiteHeader } = await import("@/components/site-header");
const admin: Viewer = { kind: "member", userId: "admin", roles: ["admin"], approval: "approved" };
const pendingAdmin: Viewer = { ...admin, approval: "pending" };
const member: Viewer = { kind: "member", userId: "member", roles: ["member"], approval: "approved" };

function login(returnTo?: string) {
  const fields = new FormData();
  fields.set("email", "viewer@example.com");
  fields.set("password", "example-password");
  if (returnTo !== undefined) fields.set("returnTo", returnTo);
  return signInWithPassword(fields);
}

describe("administrator entry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signInWithPassword.mockResolvedValue({ error: null });
    mocks.getViewer.mockResolvedValue(admin);
    mocks.getUser.mockImplementation(async () => {
      const viewer = await mocks.getViewer.mock.results.at(-1)?.value;
      return { data: { user: viewer?.userId ? { id: viewer.userId, email: viewer.userId + "@example.com" } : null } };
    });
  });

  it("opens /admin after a default sign-in by an approved administrator", async () => {
    await expect(login()).rejects.toThrow("redirect:/admin");
  });

  it.each([member, pendingAdmin])("keeps the normal default for $userId", async (viewer) => {
    mocks.getViewer.mockResolvedValue(viewer);
    await expect(login()).rejects.toThrow("redirect:/me");
  });

  it.each(["/me", "/admin/dev-docs/guidelines"])("preserves an explicit internal return address %s", async (href) => {
    await expect(login(href)).rejects.toThrow("redirect:" + href);
    expect(mocks.getViewer).not.toHaveBeenCalled();
  });

  it("uses the ordinary login error without reading roles on a bad password", async () => {
    mocks.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
    await expect(login()).rejects.toThrow("redirect:/login?notice=invalid_login");
    expect(mocks.getViewer).not.toHaveBeenCalled();
  });

  it("좁은 화면용 '관리 메뉴' 접기에 같은 링크·계정·로그아웃을 두고, 지금 화면에 aria-current를 단다(Design 12-03)", async () => {
    mocks.usePathname.mockReturnValue("/admin/automation/threads");
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    const mobile = html.slice(html.indexOf('<details class="ds-admin-menu-mobile">'));
    expect(mobile).toContain("<summary>관리 메뉴</summary>");
    expect(mobile).toContain('aria-label="관리자 메뉴(모바일)"');
    expect([...mobile.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).slice(0, 13)).toEqual(["/admin/distribution", "/admin/automation/threads", "/admin/automation/instagram", "/admin/automation/blog", "/admin/automation/tistory", "/admin/automation/wp", "/admin/home-content", "/admin/latest-content", "/admin/training", "/admin/participation", "/admin/library", "/admin/dev-docs", "/admin/profile"]);
    expect(mobile).toContain('action="/auth/signout"');
    expect((html.match(/aria-current="page"/g) ?? []).length).toBe(2); // 데스크톱·모바일 각 1
    expect(html).toContain('<a aria-current="page" class="ds-admin-ch-btn" data-ch="threads" href="/admin/automation/threads">'); // 12-12 다섯 채널은 3D 단추(class·data-ch)
    mocks.usePathname.mockReturnValue("/admin/distribution/jobs/x");
    const sub = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(sub).toContain('<a aria-current="page" href="/admin/distribution">');
    mocks.usePathname.mockReturnValue(null);
  });

  it("shows administrator navigation in the approved administrator layout", async () => {
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).toContain('aria-label="관리자 메뉴"');
    const desktop = html.slice(html.indexOf('aria-label="관리자 메뉴"'), html.indexOf("ds-admin-menu-mobile"));
    const order = [...desktop.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(["/admin/distribution", "/admin/automation/threads", "/admin/automation/instagram", "/admin/automation/blog", "/admin/automation/tistory", "/admin/automation/wp", "/admin/home-content", "/admin/latest-content", "/admin/training", "/admin/participation", "/admin/library", "/admin/dev-docs", "/admin/profile"]);
    for (const label of ["쓰레드", "인스타", "네이버블로그", "티스토리", "워드프레스", "홈화면관리", "최신콘텐츠", "훈련 기록", "개발 문서"]) expect(desktop).toContain(`>${label}</a>`);
    expect(html).not.toContain("자동화</a>"); // 12-10 밤: 자동화 꼬리 뺌
    expect(html).not.toContain(">발행</a>"); // 12-10 밤: 발행 칸 뺌
    expect(html).not.toContain('href="/admin/publish"'); // 허브는 메뉴 칸이 아님(워드프레스는 키트 화면)
    expect(html).not.toContain("개발 문서 관리</a>"); // 주인님 12-03: 메뉴 칸은 "개발 문서"로 줄임
    expect(html.split(">개발 문서</a>").length - 1).toBe(2); // 펼친 메뉴와 접힌 메뉴
    expect(html).not.toContain('href="/admin/roles"');
    expect(html).not.toContain('href="/admin"');
    expect(html).not.toContain("관리 홈");
    expect(html).not.toContain("공개 사이트");
    expect(html).toContain('action="/auth/signout"');
    expect(html).toContain('method="post"');
    expect(html).toContain("로그아웃");
  });

  it("logs out a signed-in but unapproved administrator without showing the menu", async () => {
    mocks.getViewer.mockResolvedValue(pendingAdmin);
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).toContain('action="/auth/signout"');
    expect(html).not.toContain("관리자 로그인");
    expect(html).not.toContain('href="/admin/roles"');
    expect(html).not.toContain('href="/admin/profile"');
  });

  it("shows only the administrator login link to a signed-out visitor", async () => {
    mocks.getViewer.mockResolvedValue({ kind: "anonymous", reason: "not_signed_in" });
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).toContain("관리자 로그인");
    expect(html).not.toContain("/auth/signout");
    expect(html).not.toContain('aria-label="관리자 메뉴"');
  });

  it("keeps protected navigation links out of the unapproved layout", async () => {
    mocks.getViewer.mockResolvedValue(pendingAdmin);
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).not.toContain('aria-label="관리자 메뉴"');
    expect(html).not.toContain('href="/admin/dev-docs"');
    expect(html).not.toContain('href="/admin/distribution"');
    expect(html).not.toContain('href="/admin/roles"');
    expect(html).not.toContain('href="/admin/profile"');
  });

  it("shows the signed-in account email at the top right (owner 12-03)", async () => {
    let html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).toContain("admin@example.com");
    // 낭독용 온전한 글 한 덩어리와, 화면용 @ 뒤와 점 뒤에서만 끊는 자리(주소 줄바꿈 기준 12-01)
    expect(html).toContain('<span class="ds-visually-hidden">로그인 계정 admin@example.com</span>');
    expect(html).toContain('<span aria-hidden="true">admin@<wbr/>example.<wbr/>com</span>');
    mocks.getViewer.mockResolvedValue(pendingAdmin);
    html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).toContain("admin@example.com");
    expect(html).toContain('action="/auth/signout"');
  });

  it("does not show an email that belongs to a different session user", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "someone-else", email: "other@example.com" } } });
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).not.toContain("other@example.com");
    expect(html).toContain('aria-label="관리자 메뉴"');
  });

  it("does not look up an email for a signed-out visitor", async () => {
    mocks.getViewer.mockResolvedValue({ kind: "anonymous", reason: "not_signed_in" });
    renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("keeps the public header on public pages only", () => {
    mocks.usePathname.mockReturnValue("/admin/dev-docs");
    expect(renderToStaticMarkup(createElement(SiteHeader))).toBe("");
    mocks.usePathname.mockReturnValue("/stories");
    expect(renderToStaticMarkup(createElement(SiteHeader))).toContain('aria-label="주요 메뉴"');
  });
});
