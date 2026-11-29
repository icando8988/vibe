/**
 * DEV-DOCS-APPROVED-ADMIN — /admin의 「개발 문서 관리」 카드는 D1(admin + 승인됨)일 때만 보인다.
 * 같은 화면의 콘텐츠 배포 카드와 같은 판정(decideDistributionAccess)을 쓰는지 서버 렌더로 확인한다.
 * /admin 화면 틀 자체의 역할 전용 가드(O1)는 이번 범위 밖이라 그대로 두고, 그 동작도 함께 고정한다.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({ getViewer: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/viewer")>()),
  getViewer: mocks.getViewer,
}));

const { default: AdminPage } = await import("@/app/admin/page");
const render = async (viewer: Viewer) => {
  mocks.getViewer.mockResolvedValue(viewer);
  return renderToStaticMarkup(await AdminPage());
};
const admin = (approval: "pending" | "approved" | "rejected" | "suspended"): Viewer => ({ kind: "member", userId: "u1", approval, roles: ["member", "admin"] });

describe("/admin 개발 문서 관리 카드 — 승인 판정", () => {
  beforeEach(() => mocks.getViewer.mockReset());

  it("승인된 관리자에게는 개발 문서·배포 카드가 함께 보인다", async () => {
    const html = await render(admin("approved"));
    expect(html).toContain('href="/admin/dev-docs"');
    expect(html).toContain('href="/admin/distribution"');
  });

  it.each(["pending", "rejected", "suspended"] as const)("%s 관리자에게는 개발 문서 카드가 배포 카드처럼 숨겨진다", async (approval) => {
    const html = await render(admin(approval));
    expect(html).not.toContain("/admin/dev-docs");
    expect(html).not.toContain("개발 문서 관리");
    expect(html).not.toContain("/admin/distribution");
    // O1(범위 밖): 화면 틀은 역할만 보고 열린다 — 이번 변경으로 바뀌지 않았음을 고정한다.
    expect(html).toContain("관리 기능은 DEV-007에서 연결합니다.");
  });

  it("관리자가 아니면 화면 틀부터 거절되고 카드가 없다", async () => {
    const html = await render({ kind: "member", userId: "u2", approval: "approved", roles: ["member"] });
    expect(html).toContain("관리자 권한이 필요합니다.");
    expect(html).not.toContain("/admin/dev-docs");
  });
});
