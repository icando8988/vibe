import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({ getViewer: vi.fn(), loadJobs: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/viewer")>()),
  getViewer: mocks.getViewer,
}));
vi.mock("@/server/distribution/content-page", () => ({
  loadJobs: mocks.loadJobs,
  loadContentList: async () => ({ status: "ok", data: [] }),
  isWriteConfigured: () => false,
}));

const { default: AdminPage } = await import("@/app/admin/page");
const render = async (viewer: Viewer) => {
  mocks.getViewer.mockResolvedValue(viewer);
  return renderToStaticMarkup(await AdminPage());
};
const admin = (approval: "pending" | "approved" | "rejected" | "suspended"): Viewer => ({ kind: "member", userId: "u1", approval, roles: ["member", "admin"] });

describe("/admin 운영 홈", () => {
  beforeEach(() => {
    mocks.getViewer.mockReset();
    mocks.loadJobs.mockReset().mockResolvedValue({ status: "ok", data: [] });
  });

  it("승인된 관리자에게 운영 항목과 메인 홈페이지 링크를 표시한다", async () => {
    const html = await render(admin("approved"));
    expect(html).not.toContain('href="/admin/dev-docs"');
    expect(html).toContain('href="/admin/distribution"');
    expect(html).toContain('href="/"');
    expect(html).toContain("작심천일 Home");
    expect(html).toContain("현재 확인이 필요한 게시 작업이 없습니다.");
  });

  it("조치가 필요한 게시 작업만 상세 화면으로 연결한다", async () => {
    const job = { contentId: "c1", mode: "live", channel: "threads", updatedAt: "2026-11-30", holdReason: null };
    mocks.loadJobs.mockResolvedValue({ status: "ok", data: [
      { ...job, id: "attention", status: "failed" },
      { ...job, id: "done", status: "published" },
    ] });
    const html = await render(admin("approved"));
    expect(html).toContain("확인 필요 1건");
    expect(html).toContain('href="/admin/distribution/jobs/attention"');
    expect(html).not.toContain("/jobs/done");
  });

  it.each(["pending", "rejected", "suspended"] as const)("%s 관리자 세션은 운영 데이터를 조회하지 않는다", async (approval) => {
    const html = await render(admin(approval));
    expect(html).not.toContain("/admin/dev-docs");
    expect(html).not.toContain("개발 문서 관리");
    expect(html).not.toContain("/admin/distribution");
    expect(mocks.loadJobs).not.toHaveBeenCalled();
  });

  it("관리자가 아니면 화면 틀부터 거절되고 카드가 없다", async () => {
    const html = await render({ kind: "member", userId: "u2", approval: "approved", roles: ["member"] });
    expect(html).toContain("관리자 권한이 필요합니다.");
    expect(html).not.toContain("/admin/dev-docs");
  });
});
