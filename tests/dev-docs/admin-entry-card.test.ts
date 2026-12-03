import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({ getViewer: vi.fn(), loadJobs: vi.fn(), loadRoleRequests: vi.fn() }));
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
vi.mock("@/server/admin-roles/service", () => ({ loadRoleRequests: mocks.loadRoleRequests }));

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
    mocks.loadRoleRequests.mockReset().mockResolvedValue({ status: "ok", rows: [] });
  });

  it("승인된 관리자에게 운영 항목과 메인 홈페이지 링크를 표시한다", async () => {
    const html = await render(admin("approved"));
    expect(html).not.toContain('href="/admin/dev-docs"');
    // 콘텐츠 배포 진입 영역 제거(Master msg_c0fbbf04a44d): 배포 홈·원고·채널 연결 링크 없음
    for (const href of ['href="/admin/distribution"', "/admin/distribution/contents", "/admin/distribution/connections"]) expect([href, html.includes(href)]).toEqual([href, false]);
    expect(html).not.toContain("콘텐츠 배포 홈");
    expect(html).toContain('href="/admin/roles"');
    expect(html).toContain("확인 필요 0건");
    // 좁은 폭 낱말 가운데 끊김 방지(r3): 본문 낱말 단위 줄바꿈, 가운뎃점 앞 붙임 빈칸
    expect(html).toContain('class="ds-main ds-main--keep-all"');
    expect(html.replace(/\u00a0/g, "&nbsp;")).toContain("최근 게시 작업 기준&nbsp;· 확인 필요 0건");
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

  it("관리자 권한 승인: 대기·활성 행만 확인 필요로 세고(거절·정지 제외) /admin/roles로 연결한다", async () => {
    const row = (status: string) => ({ userId: status, email: null, status, roleGrantedAt: "2026-12-03", createdAt: "2026-12-03" });
    mocks.loadRoleRequests.mockResolvedValue({ status: "ok", rows: ["pending", "active", "approved", "rejected", "suspended", "approved"].map(row) });
    const html = (await render(admin("approved"))).replace(/\u00a0/g, "&nbsp;");
    expect(html).toContain('<h2 id="admin-roles">관리자 권한 승인</h2><a href="/admin/roles">권한 승인 화면</a>');
    expect(html).toContain("승인 대기 기준&nbsp;· 확인 필요 2건");
  });

  it.each([["not_ready", "권한 데이터 연결이 설정되지 않아"], ["denied", "권한 목록을 볼 수 있는 상태가 아닙니다."], ["error", "권한 목록을 불러오지 못했습니다."]] as const)(
    "권한 목록을 읽지 못하면(%s) 건수 대신 안내를 보이고 링크는 둔다",
    async (status, text) => {
      mocks.loadRoleRequests.mockResolvedValue({ status });
      const html = await render(admin("approved"));
      expect(html).toContain(text);
      expect(html).not.toMatch(/권한 기준.*확인 필요/);
      expect(html).toContain('href="/admin/roles"');
    },
  );

  it.each(["pending", "rejected", "suspended"] as const)("%s 관리자 세션은 운영 데이터를 조회하지 않는다", async (approval) => {
    const html = await render(admin(approval));
    expect(html).not.toContain("/admin/dev-docs");
    expect(html).not.toContain("개발 문서 관리");
    expect(html).not.toContain("/admin/distribution");
    expect(mocks.loadJobs).not.toHaveBeenCalled();
    expect(mocks.loadRoleRequests).not.toHaveBeenCalled();
    expect(html).not.toContain("/admin/roles");
  });

  it("관리자가 아니면 화면 틀부터 거절되고 카드가 없다", async () => {
    const html = await render({ kind: "member", userId: "u2", approval: "approved", roles: ["member"] });
    expect(html).toContain("관리자 권한이 필요합니다.");
    expect(html).not.toContain("/admin/dev-docs");
  });
});
