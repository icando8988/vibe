import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  signInWithPassword: vi.fn(),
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
  createSupabaseServerClient: async () => ({ auth: { signInWithPassword: mocks.signInWithPassword } }),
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

  it("shows administrator navigation in the approved administrator layout", async () => {
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).toContain('aria-label="관리자 메뉴"');
    // 구현된 관리 화면 다섯 개를 위쪽 메뉴에 둔다(주인님 12-03 지시로 콘텐츠 배포, 관리자 권한 승인, 내 정보 추가).
    for (const href of ["/admin", "/admin/distribution", "/admin/roles", "/admin/dev-docs", "/admin/profile"]) {
      expect(html).toContain(`href="${href}"`);
    }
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

  it("keeps the public header on public pages only", () => {
    mocks.usePathname.mockReturnValue("/admin/dev-docs");
    expect(renderToStaticMarkup(createElement(SiteHeader))).toBe("");
    mocks.usePathname.mockReturnValue("/stories");
    expect(renderToStaticMarkup(createElement(SiteHeader))).toContain('aria-label="주요 메뉴"');
  });
});
