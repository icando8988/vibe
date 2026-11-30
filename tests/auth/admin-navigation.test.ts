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
    expect(html).toContain('href="/admin/dev-docs"');
    expect(html).not.toContain('href="/admin/distribution"');
    expect(html).not.toContain("공개 사이트");
  });

  it("keeps protected navigation links out of the unapproved layout", async () => {
    mocks.getViewer.mockResolvedValue(pendingAdmin);
    const html = renderToStaticMarkup(await AdminLayout({ children: "Body" }));
    expect(html).not.toContain('aria-label="관리자 메뉴"');
    expect(html).not.toContain('href="/admin/dev-docs"');
  });

  it("keeps the public header on public pages only", () => {
    mocks.usePathname.mockReturnValue("/admin/dev-docs");
    expect(renderToStaticMarkup(createElement(SiteHeader))).toBe("");
    mocks.usePathname.mockReturnValue("/stories");
    expect(renderToStaticMarkup(createElement(SiteHeader))).toContain('aria-label="주요 메뉴"');
  });
});
