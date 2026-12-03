import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const m = vi.hoisted(() => ({ getViewer: vi.fn() }));
vi.mock("@/lib/auth/viewer", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/viewer")>()), getViewer: m.getViewer }));

const pages = {
  instagram: (await import("@/app/admin/automation/instagram/page")).default,
  blog: (await import("@/app/admin/automation/blog/page")).default,
};
const admin: Viewer = { kind: "member", userId: "a", roles: ["admin"], approval: "approved" };

async function render(page: () => unknown) {
  const el = page() as { type: (p: unknown) => Promise<unknown>; props: unknown };
  return renderToStaticMarkup((await el.type(el.props)) as never);
}

// 쓰레드 자동화는 T1 화면으로 바뀌어 tests/distribution-front/threads-automation-view.test.ts가 맡는다(Front T1 연결판).
describe("상단 자동화 메뉴 자리(준비 중)", () => {
  beforeEach(() => m.getViewer.mockReset().mockResolvedValue(admin));

  it.each([
    ["instagram", "인스타 자동화", "Instagram 계정 연결"],
    ["blog", "블로그 자동화", "블로그 확장 연결"],
  ] as const)("%s: 승인 관리자에게 준비 중과 필요한 연결, API 등록 링크를 보인다", async (key, title, need) => {
    const html = await render(pages[key]);
    // A안 사진 띠: 머리말은 메뉴 이름, h1은 "준비 중입니다" 하나
    expect(html).toContain(`<p class="ds-admin-band-kicker">${title}</p>`);
    expect(html).toContain("<h1 id=\"page-title\">준비 중입니다</h1>");
    expect(html.split("<h1").length - 1).toBe(1);
    expect(html).toContain("기능을 옮기는 대로 이 화면에서 쓸 수 있습니다.");
    expect(html).toContain(`<li>${need}</li>`);
    expect(html).toContain('href="/admin/distribution/connections"');
  });

  it.each<[string, Viewer]>([
    ["비로그인", { kind: "anonymous", reason: "not_signed_in" }],
    ["승인 전 관리자", { ...admin, approval: "pending" }],
    ["일반 회원", { kind: "member", userId: "m", roles: ["member"], approval: "approved" }],
  ])("%s는 거절 안내만 보고 필요한 연결 목록은 보지 않는다", async (_n, viewer) => {
    m.getViewer.mockResolvedValue(viewer);
    const html = await render(pages.instagram);
    expect(html).toContain("승인된 관리자만 이용할 수 있습니다.");
    expect(html).not.toContain("필요한 연결");
  });
});
