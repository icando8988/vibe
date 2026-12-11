/**
 * 키트 글 편집 화면 위 공통 원문 띠(kit-link-slot.tsx)와 편집 경로 틀 세 곳.
 * 승인 관리자만, 조회 실패(운영 DB 표 없음 포함)는 아무것도 그리지 않음, 연결 안 됨은 저장 양식, 연결됨은 원문 띠.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ viewer: {} as Record<string, unknown>, getKitLink: vi.fn(), sp: new URLSearchParams() }));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/server/publish-hub/service", () => ({ getKitLink: m.getKitLink }));
vi.mock("@/app/admin/publish/source-actions", () => ({ captureKitAction: async () => {} }));
vi.mock("next/navigation", () => ({ useSearchParams: () => m.sp }));
const { KitLinkSlot } = await import("@/app/admin/publish/_source/kit-link-slot");

const ACTOR = "11111111-1111-4111-8111-111111111111";
const SRC = "22222222-2222-4222-8222-222222222222";
const RK = "44444444-4444-4444-8444-444444444444";
const ADMIN = { kind: "member", approval: "approved", roles: ["admin"], userId: ACTOR };
const draw = async (channel: "threads" | "instagram" | "naver_blog" = "threads", id = "abc_123") => {
  const el = await KitLinkSlot({ channel, kitPostId: id });
  return el ? renderToStaticMarkup(el) : "";
};
const hidden = (h: string) => Object.fromEntries([...h.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g)].map((x) => [x[1], x[2]]));

beforeEach(() => {
  vi.clearAllMocks();
  m.viewer = { ...ADMIN };
  m.sp = new URLSearchParams();
});

describe("키트 편집 화면 위 공통 원문 띠", () => {
  it("연결 안 된 글: 저장 양식(채널·글 번호·새 요청 키)과 [공통 원문으로 저장]", async () => {
    m.getKitLink.mockResolvedValue({ ok: true, data: { linked: false } });
    const h = await draw("naver_blog", "42");
    expect(m.getKitLink).toHaveBeenCalledWith({ actorId: ACTOR, channel: "naver_blog", kitPostId: "42" });
    expect(h).toContain('<form class="ds-cs-kit-slot"');
    expect(h).toContain('value="capture"');
    const v = hidden(h);
    expect(v.channel).toBe("naver_blog");
    expect(v.kit_post_id).toBe("42");
    expect(v.request_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(h).not.toContain('role="alert"');
  });

  it("연결된 글: 원문 판·새 판·원문 보기, 저장 양식 없음", async () => {
    m.getKitLink.mockResolvedValue({ ok: true, data: { linked: true, item_id: SRC, title: "첫날", source_version: 2, latest_version: 5, stale: true, origin: false, archived: false } });
    const h = await draw();
    expect(h).toContain("참조 원문 v2");
    expect(h).toContain("새 버전(v5)");
    expect(h).toContain(`href="/admin/publish/${SRC}"`);
    expect(h).not.toContain("<form");
  });

  it("관리자가 아님·조회 실패·예외·응답 망가짐·틀린 글 번호는 아무것도 그리지 않음(키트 화면만)", async () => {
    m.viewer = { kind: "guest" };
    expect(await draw()).toBe("");
    m.viewer = { ...ADMIN };
    m.getKitLink.mockResolvedValueOnce({ ok: false, code: "FAILED", message: "m" });
    expect(await draw()).toBe("");
    m.getKitLink.mockRejectedValueOnce(new Error("relation does not exist"));
    expect(await draw()).toBe("");
    m.getKitLink.mockResolvedValueOnce({ ok: true, data: { linked: true, item_id: SRC } });
    expect(await draw()).toBe("");
    expect(await draw("threads", "../x")).toBe("");
    expect(m.getKitLink).toHaveBeenCalledTimes(3);
  });

  it.each(["NOT_FOUND", "DENIED", "INVALID_INPUT", "FAILED"])("편집 띠 계약 %s(남의 글·없는 글·관리자 아님 등)는 띠도 저장 양식도 없음", async (code) => {
    m.getKitLink.mockResolvedValue({ ok: false, code, message: "m" });
    const h = await draw("instagram", "someone_else_post");
    expect(h).toBe("");
    expect(h).not.toContain("capture");
  });

  it("내 글인데 연결 없음(linked false)만 저장 양식, 연결 있음만 원문 정보", async () => {
    m.getKitLink.mockResolvedValueOnce({ ok: true, data: { linked: false } });
    const a = await draw();
    expect(a).toContain('value="capture"');
    expect(a).not.toContain("참조 원문");
    m.getKitLink.mockResolvedValueOnce({ ok: true, data: { linked: true, item_id: SRC, title: "첫날", source_version: 1, latest_version: 1, stale: false, origin: true, archived: false } });
    const b = await draw();
    expect(b).toContain("참조 원문 v1");
    expect(b).not.toContain('value="capture"');
  });

  it("저장 실패로 돌아오면 안내, 다시 시도 가능한 실패는 주소의 같은 요청 키", async () => {
    m.getKitLink.mockResolvedValue({ ok: true, data: { linked: false } });
    m.sp = new URLSearchParams({ ks_error: "IMAGE_IMPORT_FAILED", ks_rk: RK });
    const h = await draw();
    expect(h).toContain('role="alert"');
    expect(h).toContain('value="retry"');
    expect(hidden(h).request_key).toBe(RK);
    m.sp = new URLSearchParams({ ks_error: "WHAT", ks_rk: "bad" });
    const u = await draw();
    expect(u).toContain('role="alert"');
    expect(hidden(u).request_key).not.toBe("bad");
  });

  it("편집 경로 틀 세 곳이 채널별 띠를 키트 화면 위에 얹고, 키트 편집 화면 파일은 그대로", () => {
    const rd = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
    expect(rd("src/app/admin/automation/threads/posts/[id]/edit/layout.tsx")).toContain('<KitLinkSlot channel="threads" kitPostId={id} />');
    expect(rd("src/app/admin/automation/instagram/posts/[id]/edit/layout.tsx")).toContain('<KitLinkSlot channel="instagram" kitPostId={id} />');
    const blog = rd("src/app/admin/automation/blog/posts/[id]/edit/layout.tsx");
    expect(blog).toContain('<KitLinkSlot channel="naver_blog" kitPostId={id} />');
    expect(blog.indexOf("await requireProgramAccess()")).toBeLessThan(blog.indexOf("<KitLinkSlot"));
    for (const k of ["threads", "instagram", "blog"]) expect(rd(`src/app/admin/automation/${k}/posts/[id]/edit/page.tsx`)).not.toContain("KitLinkSlot");
  });
});
