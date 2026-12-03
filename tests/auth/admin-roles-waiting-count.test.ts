import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

// 승인 화면 숫자도 관리 홈과 같은 기준: pending·active만 승인 대기(Master msg_4588d636c1bf 4번, msg_c598fa52a19b).
const mocks = vi.hoisted(() => ({ getViewer: vi.fn(), loadRoleRequests: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/viewer")>()),
  getViewer: mocks.getViewer,
}));
vi.mock("@/server/admin-roles/service", () => ({ loadRoleRequests: mocks.loadRoleRequests, decideRoleRequest: vi.fn() }));
vi.mock("@/app/admin/roles/actions", () => ({ decideRoleRequestAction: vi.fn() }));

const { default: AdminRolesPage } = await import("@/app/admin/roles/page");
const admin: Viewer = { kind: "member", userId: "00000000-0000-4000-8000-000000000000", roles: ["member", "admin"], approval: "approved" };
const row = (status: string, i: number) => ({
  userId: `00000000-0000-4000-8000-00000000000${i + 1}`, email: null, status, roleGrantedAt: "2026-12-03T00:00:00Z", createdAt: "2026-12-03T00:00:00Z",
  decidedAt: null, decidedBy: null, reason: null,
});

describe("/admin/roles 승인 대기 건수", () => {
  beforeEach(() => {
    mocks.getViewer.mockResolvedValue(admin);
  });

  it("거절·정지·승인 행은 빼고 대기·활성 행만 센다", async () => {
    mocks.loadRoleRequests.mockResolvedValue({ status: "ok", rows: ["pending", "active", "approved", "rejected", "suspended"].map(row) });
    const html = renderToStaticMarkup(await AdminRolesPage({ searchParams: Promise.resolve({}) })).replace(/\u00a0/g, "&nbsp;");
    expect(html).toContain("승인 대기 2건&nbsp;· 전체 5건");
    expect(html).not.toContain("승인 전 계정");
    // 낱말 단위 줄바꿈(Design DESIGN-ADMIN-ROLES-KEEPALL-20261203)
    expect(html).toContain('class="ds-main ds-main--keep-all"');
    // 계정 카드는 .dc-console 안에 있어야 .dc-panel·.dc-facts 꾸밈이 걸린다
    expect(html).toMatch(/<div class="dc-console"><section class="dc-panel dc-block"[^>]*><dl class="dc-facts">/);
    expect(html.match(/class="dc-panel dc-block"/g)?.length).toBe(5);
  });
});
