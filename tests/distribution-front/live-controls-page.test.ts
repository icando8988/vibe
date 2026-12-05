/**
 * 게시 스위치 화면 /admin/distribution/controls — 판정과 서버 렌더 문자열(브라우저 실측 아님).
 * 근거: 주인님 12-01 전용 화면 결정, Claude-master msg_ea4ca4211bae·msg_8bbc5c4a516b·msg_a0c3120bca89·msg_923064880219,
 * Design msg_6e16986510f8·msg_ca28b7ce5d20, Tester msg_97a31ca286d1, Backend getPublishSwitchBoard 2825f7bb.
 */
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishSwitchBoard, ScopeRow } from "@/server/distribution/runtime-controls-board";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/admin/distribution/controls" }));
vi.mock("@/components/distribution-console/guard", () => ({ denyUnlessDistributionAdmin: async () => null }));
const state: { board: PublishSwitchBoard } = { board: { status: "error" } };
vi.mock("@/server/distribution/runtime-controls-board", () => ({ getPublishSwitchBoard: async () => state.board }));
vi.mock("@/app/admin/distribution/controls/actions", () => ({ setLiveControlAction: async () => ({}) }));

const Page = (await import("@/app/admin/distribution/controls/page")).default;
const { SCOPE_ORDER, heldText, liveStatusOf, savedBody, toggleText } = await import("@/components/distribution-console/live-controls-model");

const row = (scope: NonNullable<ScopeRow>["scope"], dbOn: boolean, version = 3): ScopeRow => ({ scope, dbOn, version, reason: "점검", updatedAt: "2026-12-04T03:00:00Z" });
const okBoard = (p: Partial<Extract<PublishSwitchBoard, { status: "ok" }>> = {}): PublishSwitchBoard => ({
  status: "ok",
  rows: { global: row("global", false), threads: row("threads", true, 7), instagram: row("instagram", false), blog: row("blog", false) },
  threads: { open: false, off: ["global_switch"], heldJobs: { count: 2, more: false } },
  instagram: { open: false, liveBuilt: false, heldJobs: { count: 0, more: false } },
  blog: { manualOnly: true },
  ...p,
});
const render = async (sp: Record<string, string> = {}) => renderToStaticMarkup((await Page({ searchParams: Promise.resolve(sp) })) as ReactElement);

beforeEach(() => {
  state.board = okBoard();
});

describe("판정", () => {
  it("순서, 실제 게시 상태, 멈춘 작업 수 글", () => {
    expect(SCOPE_ORDER).toEqual(["global", "threads", "blog"]); // Instagram 칸은 12-06 화면에서 뺌(서버 값은 그대로)
    expect(liveStatusOf({ status: "error" })).toBe("unknown");
    expect(liveStatusOf(okBoard({ threads: { open: null, off: [], heldJobs: null } }))).toBe("unknown");
    expect(liveStatusOf(okBoard({ threads: { open: true, off: [], heldJobs: null } }))).toBe("open");
    expect(liveStatusOf(okBoard())).toBe("closed");
    expect(heldText(null)).toBe("확인 불가");
    expect(heldText({ count: 100, more: true })).toBe("100건 이상");
    expect(heldText({ count: 2, more: false })).toBe("2건");
  });
  it("켜기·끄기 결과 안내(멈춘 작업은 새로 발행)", () => {
    expect(toggleText("threads", true)).toEqual({ button: "Threads 끄기", confirm: "끄면 새 게시와 기다리던 작업이 멈춥니다. 다시 켠 뒤 멈춘 작업은 새로 발행해야 합니다. 이미 게시된 글은 그대로입니다.", next: "off" });
    expect(toggleText("global", false).confirm).toBe("켜면 함께 켜진 채널에서 지금 발행으로 실제 게시할 수 있습니다. 꺼진 동안 멈춘 작업은 새로 발행해야 합니다.");
    expect(toggleText("threads", false).confirm).toBe("켜면 지금 발행으로 Threads에 실제 게시할 수 있습니다(전체 게시도 켜져 있고 서버 설정과 계정 연결 정보가 준비됐을 때). 꺼진 동안 멈춘 작업은 새로 발행해야 합니다.");
    expect(toggleText("threads", false).confirm).toContain("서버 설정과 계정 연결 정보가 준비됐을 때");
    expect(toggleText("instagram", false).confirm).toBe("켜도 지금은 실제 게시가 일어나지 않습니다. 바꾼 기록만 남습니다.");
    expect(toggleText("blog", true).confirm).toBe("켜고 꺼도 게시에는 영향이 없고 바꾼 기록만 남습니다.");
    expect(savedBody("0")).toBe("이미 같은 상태라 바뀐 것이 없습니다.");
    expect(savedBody("1")).toBeNull();
  });
});

describe("화면", () => {
  it("띠 없음, 제목 하나, 메뉴 지금 위치, 스위치 세 칸과 양식 세 개(Instagram 없음), 'gate' 낱말 없음", async () => {
    const html = await render();
    expect(html).not.toContain("ds-admin-band");
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("<summary>메뉴 · 현재: 게시 스위치</summary>");
    expect(html).toMatch(/<a (?=[^>]*href="\/admin\/distribution\/controls")(?=[^>]*aria-current="true")/);
    for (const s of ["전체 게시", "Threads", "블로그"]) expect(html).toContain(`>${s}</h2>`);
    expect(html).not.toContain(">Instagram</h2>");
    expect(html).not.toContain('value="instagram"');
    expect(html.match(/name="confirmLiveControl"/g)).toHaveLength(3);
    expect(html).not.toMatch(/gate/i);
  });
  it("맨 위 안내: 실제 값(닫힘 이유·조건·멈춘 작업 수·풀리지 않음), 위 줄 '실제 게시 닫힘'", async () => {
    const html = await render();
    expect(html).toContain("실제 게시 닫힘</span>");
    expect(html).toContain("지금 실제 게시: Threads 닫힘");
    expect(html).toContain("Threads 실제 게시는 서버 설정, 전체 게시 스위치, Threads 스위치가 모두 켜져 있고 계정 연결 정보가 준비돼야 열립니다.");
    expect(html).toContain("<li>관리자 게시 스위치에서 전체 게시가 꺼져 있습니다.</li>");
    expect(html).toContain("스위치가 꺼져 멈춘 작업: Threads 2건</p>");
    expect(html).toContain("멈춘 작업은 스위치를 다시 켜도 저절로 풀리지 않습니다.");
  });
  it("열림이면 이유 목록 없이 '열림', 확인 불가면 그렇게", async () => {
    state.board = okBoard({ threads: { open: true, off: [], heldJobs: { count: 100, more: true } } });
    let html = await render();
    expect(html).toContain("실제 게시 열림</span>");
    expect(html).toContain("지금 실제 게시: Threads 열림");
    expect(html).not.toMatch(/<li>[^<]*꺼져 있습니다/);
    expect(html).toContain("Threads 100건 이상");
    state.board = okBoard({ threads: { open: null, off: [], heldJobs: null } });
    html = await render();
    expect(html).toContain("실제 게시 확인 불가</span>");
    expect(html).toContain("스위치가 꺼져 멈춘 작업: Threads 확인 불가</p>");
    expect(html).toContain("지금 실제 게시: Threads 확인 불가(스위치 기록 없음)");
  });
  it("양식: 반대 상태로, 렌더 버전 그대로, 이유 필수 500자·보이는 도움말, 확인 칸 ds-confirm-check", async () => {
    const html = await render();
    expect(html).toContain('<input type="hidden" name="scope" value="threads"/><input type="hidden" name="enabled" value="off"/><input type="hidden" name="expectedVersion" value="7"/>');
    expect(html).toContain('<input type="hidden" name="scope" value="global"/><input type="hidden" name="enabled" value="on"/>');
    expect(html).toMatch(/<textarea id="lc-threads-reason" name="reason" rows="2" required="" maxLength="500" aria-describedby="lc-threads-reason-help"/);
    expect(html).toContain('<p id="lc-threads-reason-help" class="ds-muted">예: 점검을 마쳐 다시 엽니다.</p>');
    expect(html).toContain('<label class="ds-confirm-check"><input type="checkbox" required="" name="confirmLiveControl"/><span>끄면 새 게시와 기다리던 작업이 멈춥니다.');
    expect(html).toContain(">Threads 끄기</button>");
  });
  it("행이 없으면 확인 불가·그 스위치 양식 없음", async () => {
    state.board = okBoard({ rows: { global: row("global", false), threads: null, instagram: row("instagram", false), blog: row("blog", false) } });
    const html = await render();
    expect(html).toContain("<p><strong>확인 불가</strong></p>");
    expect(html.match(/name="confirmLiveControl"/g)).toHaveLength(2);
    expect(html).not.toContain('value="threads"');
  });
  it("읽기 실패·거절이면 양식 없이 안내, 위 줄 확인 불가", async () => {
    for (const status of ["error", "denied"] as const) {
      state.board = { status };
      const html = await render();
      expect(html).toContain("스위치 상태를 확인하지 못했습니다");
      expect(html).toContain("실제 게시 확인 불가</span>");
      expect(html).not.toMatch(/<form|<button/);
    }
  });
  it("저장 결과: 바뀐 것이 없으면 그렇게 안내", async () => {
    expect(await render({ notice: "saved", changed: "0" })).toContain("이미 같은 상태라 바뀐 것이 없습니다.");
    expect(await render({ notice: "saved", changed: "1" })).not.toContain("이미 같은 상태라");
  });
});
