/**
 * 발행 허브 관리자 화면(FRONT-PUBLISH-HUB, 2026-12-10). 표시 규칙·세 화면·서버 동작 배선을 확인한다.
 * Backend 함수(@/server/publish-hub/*)와 getViewer는 가짜. 미리보기 기본값(suggestPreview)·전체 상태(overallStatus)는 실제 순수 함수.
 * 단추 조건은 계약 4절 + DB 분기(publish_hub_queue·resolve·cancel_target, Backend R3: 한 번 보낸 줄은 저장해도 상태 유지).
 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const ACTOR = "11111111-1111-4111-8111-111111111111";
const m = vi.hoisted(() => ({
  viewer: { kind: "member", userId: "11111111-1111-4111-8111-111111111111", approval: "approved", roles: ["admin"] } as Record<string, unknown>,
  listItems: vi.fn(), getItem: vi.fn(), saveItem: vi.fn(), saveTarget: vi.fn(), queuePublish: vi.fn(), cancelTarget: vi.fn(), resolveTarget: vi.fn(),
  getSettings: vi.fn(), saveSettings: vi.fn(), saveWordpressPassword: vi.fn(), deleteWordpressPassword: vi.fn(), getHubSwitches: vi.fn(), setHubSwitch: vi.fn(),
  getTistoryHandoff: vi.fn(), markTistoryHandoffCopied: vi.fn(),
  prepareHubImageUpload: vi.fn(), signHubImagePreviews: vi.fn(), getHubImageCleanup: vi.fn(), setHubImageCleanupMode: vi.fn(),
  runPublishHubTarget: vi.fn(), testWordpressConnection: vi.fn(), lookupWordpressTarget: vi.fn(),
  readLiveControls: vi.fn(), revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/server/publish-hub/service", async () => {
  const tr = await vi.importActual<typeof import("@/server/publish-hub/transform")>("@/server/publish-hub/transform");
  return {
    listItems: m.listItems, getItem: m.getItem, saveItem: m.saveItem, saveTarget: m.saveTarget, queuePublish: m.queuePublish, cancelTarget: m.cancelTarget, resolveTarget: m.resolveTarget,
    getSettings: m.getSettings, saveSettings: m.saveSettings, saveWordpressPassword: m.saveWordpressPassword, deleteWordpressPassword: m.deleteWordpressPassword,
    getHubSwitches: m.getHubSwitches, setHubSwitch: m.setHubSwitch,
    getTistoryHandoff: m.getTistoryHandoff, markTistoryHandoffCopied: m.markTistoryHandoffCopied,
    suggestPreview: tr.buildPreview, overallStatus: tr.overallStatus, HUB_PLATFORMS: tr.HUB_PLATFORMS,
  };
});
vi.mock("@/server/publish-hub/images-service", () => ({ prepareHubImageUpload: m.prepareHubImageUpload, signHubImagePreviews: m.signHubImagePreviews, getHubImageCleanup: m.getHubImageCleanup, setHubImageCleanupMode: m.setHubImageCleanupMode }));
vi.mock("@/server/publish-hub/worker-service", () => ({ runPublishHubTarget: m.runPublishHubTarget, testWordpressConnection: m.testWordpressConnection, lookupWordpressTarget: m.lookupWordpressTarget }));
vi.mock("@/server/distribution/runtime-controls-view", () => ({ readLiveControls: m.readLiveControls }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  usePathname: () => "/admin/publish",
}));

const ITEM = "22222222-2222-4222-8222-222222222222";
let n = 0;
const tid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const item = (over: Record<string, unknown> = {}) => ({
  id: ITEM, title: "몽골 초원 300km를 달린 셋째 주 기록", bodyHtml: "<p>셋째 주는 바람과의 싸움이었습니다.</p>", summary: "바람이 거센 초원에서 하루 40km씩.",
  tags: ["몽골", "자전거"], images: [{ path: "hub/0123456789abcdef0123456789abcdef.jpg" }], coverIndex: 0, linkUrl: "https://example.com/week-3",
  version: 7, createdAt: "2026-12-09T05:10:00Z", updatedAt: "2026-12-09T05:10:00Z", archivedAt: null, ...over,
});
const target = (over: Record<string, unknown>) => ({
  id: tid(), itemId: ITEM, platform: "wordpress", preview: {}, status: "draft", scheduledAt: null, externalUrl: null, externalId: null,
  errorCode: null, errorMessage: null, finalSent: false, resendApprovals: 0, publishedAt: null, version: 3,
  sourceVersion: null, latestVersion: null, stale: false, edited: false, ...over,
});
const SETTINGS = { wpSiteUrl: "https://blog.example.com", wpUsername: "journey-admin", wpDefaultCategoryId: null, wpPostStatus: "draft", tistoryBlogUrl: null, wpPasswordSaved: true, version: 2 };
const SW = (wp: boolean) => ({ ok: true, data: [
  { scope: "global", liveEnabled: true, version: 4, reason: "운영 시작", updatedAt: "2026-12-09T01:00:00Z" },
  { scope: "wordpress", liveEnabled: wp, version: 2, reason: "첫 연결 시험 전", updatedAt: "2026-12-09T02:00:00Z" },
  { scope: "tistory", liveEnabled: false, version: 1, reason: "2차", updatedAt: "2026-12-09T02:00:00Z" },
] });
const LIVE = { status: "ok", data: [
  { scope: "global", liveEnabled: true }, { scope: "threads", liveEnabled: false }, { scope: "instagram", liveEnabled: true }, { scope: "blog", liveEnabled: true },
] };
const html = (s: string) => s.replace(/<!-- -->/g, "");
const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};
const S0 = { seq: 0, tone: null, message: null };
async function redirected(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { to?: string }).to ?? "";
  }
  return "";
}

beforeEach(() => {
  vi.clearAllMocks();
  m.viewer = { kind: "member", userId: ACTOR, approval: "approved", roles: ["admin"] };
  m.getSettings.mockResolvedValue({ ok: true, data: SETTINGS });
  m.getHubSwitches.mockResolvedValue(SW(false));
  m.readLiveControls.mockResolvedValue(LIVE);
  m.signHubImagePreviews.mockResolvedValue({ ok: true, data: ["https://storage.example/signed-1"] });
  m.getHubImageCleanup.mockResolvedValue({ ok: true, data: { mode: "count", version: 1, updatedAt: null, lastRun: null } });
});

describe("표시 규칙(labels)", async () => {
  const L = await import("@/app/admin/publish/_view/labels");
  it("상태 8개 이름·색은 시안 2절 그대로, 예약이면 시각(한국 시간)", () => {
    const b = (status: string, extra: Record<string, unknown> = {}) => L.statusBadge({ status, platform: "naver_blog", scheduledAt: null, ...extra } as never);
    expect(["draft", "queued", "publishing", "published", "needs_human", "failed", "unknown", "cancelled"].map((s) => b(s).text)).toEqual(["준비", "대기", "보내는 중", "올라감", "네이버에서 발행 필요", "실패", "확인 필요", "취소됨"]);
    expect(b("unknown").tone).toBe("warn");
    expect(L.statusBadge({ status: "needs_human", platform: "tistory", scheduledAt: null }).text).toBe("티스토리에서 발행 필요");
    expect(b("queued", { scheduledAt: "2026-12-10T00:00:00Z" })).toEqual({ text: "대기 · 예약 12-10 09:00", tone: "info" });
    expect(L.statusBadge({ status: "queued", platform: "threads", scheduledAt: "2026-12-10T00:00:00Z" }, "list").text).toBe("예약 12-10 09:00");
    expect(L.longWhen("2026-12-09T05:10:00Z")).toBe("12월 9일 오후 2:10");
    expect(L.kstLocalToIso("2026-12-10T09:00")).toBe("2026-12-10T09:00:00+09:00");
    expect(L.kstLocalToIso("2026-12-10")).toBeNull();
  });

  it("단추 = 서버 허용 조건(계약 4절·DB 분기) 전체 표", () => {
    const acts = (over: Record<string, unknown>) => {
      const a = L.targetModel(target(over) as never, true).actions;
      return [a.publish ?? "-", a.cancel ? "취소" : "-", a.markUrl ? "주소" : "-", a.dismiss ? "닫기" : "-", a.approve ? "승인" : "-", a.wpCheck ? "확인" : "-", a.editPreview ? "편집" : "-"].join(" ");
    };
    expect(acts({ status: "draft" })).toBe("발행 - - - - - 편집");
    expect(acts({ status: "queued" })).toBe("- 취소 - - - - -");
    expect(acts({ status: "publishing" })).toBe("- - - - - - -");
    expect(acts({ status: "published", externalUrl: "https://blog.example.com/p/1" })).toBe("- - - - - - -");
    expect(acts({ status: "needs_human", platform: "naver_blog" })).toBe("- - 주소 닫기 - - -");
    expect(acts({ status: "failed" })).toBe("다시 발행 - 주소 닫기 - - 편집");
    expect(acts({ status: "failed", finalSent: true, errorCode: "WP_REJECTED_400" })).toBe("- - 주소 닫기 승인 - 편집");
    expect(acts({ status: "unknown", platform: "wordpress", finalSent: true })).toBe("- - 주소 닫기 승인 확인 -");
    expect(acts({ status: "unknown", platform: "threads", finalSent: true })).toBe("- - 주소 닫기 승인 - -");
    expect(acts({ status: "cancelled" })).toBe("다시 발행 - - - - - 편집");
    expect(acts({ status: "cancelled", finalSent: true })).toBe("- - - - 승인 - 편집");
    expect(acts({ status: "draft", platform: "tistory" })).toBe("발행 - - - - - 편집");
    // 올라감 링크는 https만
    expect(L.targetModel(target({ status: "published", externalUrl: "javascript:alert(1)" }) as never, true).actions.openUrl).toBeNull();
  });

  it("스위치 꺼짐 두 가지(SWITCH_OFF 다시 발행, SWITCH_OFF_AFTER_MARK 승인만)·네이버 예전 내용은 경고 안내(실패 아님)", () => {
    const off = L.targetModel(target({ status: "failed", platform: "threads", errorCode: "SWITCH_OFF", errorMessage: "스위치 꺼짐" }) as never, true);
    expect(off.badges.map((b) => b.text)).toEqual(["실패", "스위치 꺼짐"]);
    expect(off.actions.publish).toBe("다시 발행");
    expect(off.switchLink).toBe(true);
    const after = L.targetModel(target({ status: "failed", platform: "instagram", errorCode: "SWITCH_OFF_AFTER_MARK", finalSent: true }) as never, true);
    expect(after.actions.publish).toBeNull();
    expect(after.actions.approve).toContain("스위치를 켜고, 인스타그램에 글이 없는 것을 확인한 뒤에만 승인하세요.");
    const old = L.targetModel(target({ status: "needs_human", platform: "naver_blog", errorCode: "NAVER_OLD_CONTENT", errorMessage: "네이버에서 지금 미리보기대로 고친 뒤 발행해 주세요." }) as never, true);
    expect(old.notice).toEqual({ title: "네이버 입력기의 글은 예전 내용입니다", body: "네이버에서 지금 미리보기대로 고친 뒤 발행해 주세요." });
    expect(old.badges).toEqual([{ text: "네이버에서 발행 필요", tone: "todo" }]);
    expect(old.rowTone).toBe("todo");
  });

  it("스위치를 미리 표시하고 티스토리 수동 인계를 고를 수 있다", () => {
    const open = L.switchOpen(SW(false).data as never, LIVE.data);
    expect(open).toEqual({ wordpress: false, tistory: false, naver_blog: true, instagram: true, threads: false });
    expect(L.switchOpen(null, null).wordpress).toBeNull();
    const rows = L.pickRows([target({ platform: "wordpress", status: "draft" })] as never, open, SETTINGS as never);
    expect(rows.map((r) => [r.platform, r.switchOff, r.ready, r.checked])).toEqual([
      ["wordpress", true, true, true], ["naver_blog", false, true, false], ["instagram", false, true, false], ["threads", true, true, false], ["tistory", true, true, false],
    ]);
    expect(rows[0]?.desc).toContain("blog.example.com에 {}로 올라갑니다.");
    expect(rows[0]?.strong).toBe("임시 글");
  });

  it("사람 손 필요 수·연결 시험 결과 문구", () => {
    expect(L.handsNeeded([{ targets: [{ status: "needs_human" }, { status: "unknown" }, { status: "published" }] }])).toEqual({ total: 2, text: "플랫폼에서 발행 버튼 누르기 1건, 올라갔는지 확인 1건이 있습니다." });
    expect(L.handsNeeded([{ targets: [{ status: "draft" }] }])).toBeNull();
    expect(L.connectionNotice({ ok: true, name: "원더풀 블로그", canPublish: false })).toEqual({ tone: "info", title: "연결됨: 원더풀 블로그", body: "임시 글만 만들 수 있는 계정입니다. 바로 공개는 워드프레스 권한을 올린 뒤 쓸 수 있습니다." });
    expect(L.connectionNotice({ ok: false, reason: "bad_credentials", message: "사용자 이름이나 비밀번호가 맞지 않습니다." }).title).toBe("연결 안 됨: 사용자 이름이나 비밀번호가 틀립니다");
  });
});

describe("목록 /admin/publish", () => {
  it("원문마다 플랫폼 5칸, 고르지 않은 곳은 '고르지 않음', 사람 손 필요 안내, 사진 띠", async () => {
    m.listItems.mockResolvedValue({ ok: true, data: [{ id: ITEM, title: "셋째 주", createdAt: "2026-12-09T05:10:00Z", archivedAt: null, version: 7, targets: [
      { id: tid(), platform: "wordpress", status: "published", externalUrl: "https://blog.example.com/p/1", scheduledAt: null, errorCode: null },
      { id: tid(), platform: "naver_blog", status: "needs_human", externalUrl: null, scheduledAt: null, errorCode: null },
    ] }] });
    const { default: Page } = await import("@/app/admin/publish/page");
    const p = html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })));
    expect(m.listItems).toHaveBeenCalledWith({ actorId: ACTOR, limit: 200 });
    expect(p).toContain('<section class="ds-admin-band" aria-labelledby="page-title">');
    expect(p).toContain('<li class="ds-ph-chip"><b>워드프레스</b><span class="ds-pp-badge ds-pp-badge--ok">올라감</span></li>');
    expect(p).toContain('<li class="ds-ph-chip"><b>티스토리</b><span class="ds-pp-badge ds-pp-badge--off">고르지 않음</span></li>');
    expect(p).toContain("사람 손이 필요한 줄 1개");
    expect(p).toContain('<p class="ds-pp-when">사람 발행 대기</p>');
    expect(p).toContain('href="/admin/publish/new">새 원문 쓰기</a>');
  });
  it("관리자가 아니면 안내만, 목록 함수를 부르지 않음", async () => {
    m.viewer = { kind: "member", userId: ACTOR, approval: "pending", roles: [] };
    const { default: Page } = await import("@/app/admin/publish/page");
    const p = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(p).toContain("승인된 관리자만 이용할 수 있습니다");
    expect(m.listItems).not.toHaveBeenCalled();
  });
});

describe("원문 /admin/publish/[id]", () => {
  async function render(targets: unknown[], notice?: string) {
    m.getItem.mockResolvedValue({ ok: true, data: { item: item(), targets } });
    const { default: Page } = await import("@/app/admin/publish/[id]/page");
    return html(renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ITEM }), searchParams: Promise.resolve(notice ? { notice } : {}) })));
  }
  it("스위치가 꺼진 플랫폼도 고를 수 있고 결과판은 플랫폼별 처리를 표시한다", async () => {
    const p = await render([
      target({ platform: "wordpress", status: "unknown", finalSent: true }),
      target({ platform: "naver_blog", status: "needs_human", errorCode: "NAVER_OLD_CONTENT", errorMessage: "지금 미리보기대로 고친 뒤 발행해 주세요." }),
      target({ platform: "threads", status: "draft" }),
    ]);
    expect(p).toContain('<input type="checkbox" id="p-threads" name="platforms" checked="" value="threads"/><label for="p-threads">쓰레드<span class="ds-pp-badge ds-pp-badge--off">스위치 꺼짐</span></label>');
    expect(p).toContain('<input type="checkbox" id="p-tistory" name="platforms" value="tistory"/>');
    expect(p).toContain("<strong>임시 글</strong>로 올라갑니다.");
    expect(p).toContain('<button class="ds-button ds-button--primary" type="submit">확인</button>');
    expect(p).toContain("<summary>다시 보내기 승인</summary>");
    expect(p).toContain('<div class="ds-notice ds-notice--warning"><strong class="ds-notice-title">네이버 입력기의 글은 예전 내용입니다</strong><p>지금 미리보기대로 고친 뒤 발행해 주세요.</p></div>');
    expect(p).not.toContain("시안 설명");
    expect(p).not.toContain("ds-ph-note");
    expect(p).toContain('src="https://storage.example/signed-1"');
    expect(m.runPublishHubTarget).not.toHaveBeenCalled();
  });
  it("티스토리 수동 발행 대기에는 복사할 내용과 글쓰기 링크를 표시한다", async () => {
    const tistory = target({ platform: "tistory", status: "needs_human" });
    m.getTistoryHandoff.mockResolvedValue({ ok: true, data: {
      title: "티스토리 제목", html: "<p>글과 사진</p>", tags: ["여행"], packageHash: "a".repeat(64), copiedAt: null,
      writeUrl: "https://journey.tistory.com/manage/newpost",
    } });
    const markup = await render([tistory]);
    expect(m.getTistoryHandoff).toHaveBeenCalledWith({ actorId: ACTOR, targetId: tistory.id });
    expect(markup).toContain("본문 HTML 복사");
    expect(markup).toContain("&lt;p&gt;글과 사진&lt;/p&gt;");
    expect(markup).toContain('href="https://journey.tistory.com/manage/newpost"');
    expect(markup).toContain("<summary>주소 적기</summary>");
  });
  it("미리보기 편집: 보내는 중·사람 발행 대기 줄은 저장 칸 없음, 한 번 보낸 실패 줄은 저장 + 안내(R3)", async () => {
    const p = await render([
      target({ platform: "instagram", status: "failed", finalSent: true, errorCode: "INSTAGRAM_FAILED", preview: { caption: "캡션", images: [] } }),
      target({ platform: "threads", status: "publishing", preview: { text: "글", image: null } }),
    ]);
    expect(p).toContain("이미 마지막 요청을 보낸 곳입니다. 저장해도 지금 상태는 그대로이고");
    expect(p).toContain("<summary>쓰레드 미리보기</summary><div class=\"ds-pp-form\"><p>보내는 중이거나 이미 처리된 곳이라 지금은 미리보기를 고칠 수 없습니다.</p>");
    expect(p).toContain('<textarea name="caption" maxLength="2200">캡션</textarea>');
  });
  it("없는 원문·모양이 틀린 번호는 404", async () => {
    m.getItem.mockResolvedValue({ ok: false, code: "NOT_FOUND", message: "원문을 찾을 수 없습니다." });
    const { default: Page } = await import("@/app/admin/publish/[id]/page");
    await expect(Page({ params: Promise.resolve({ id: ITEM }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    await expect(Page({ params: Promise.resolve({ id: "x" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  });
});

describe("연결 설정 /admin/publish/settings", () => {
  it("비밀번호는 저장 여부만 표시하고 워드프레스와 티스토리 스위치를 바꿀 수 있다", async () => {
    const { default: Page } = await import("@/app/admin/publish/settings/page");
    const p = html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ notice: "password_saved" }) })));
    expect(p).toContain("비밀번호를 저장했습니다");
    expect(p).toContain('<span class="ds-pp-badge ds-pp-badge--ok">저장됨</span>');
    expect(p).toContain('<input type="password" autoComplete="new-password" required="" name="password"/>');
    expect(p).toContain('<div class="ds-ph-switch-head">워드프레스<span class="ds-pp-badge ds-pp-badge--off">스위치 꺼짐</span></div>');
    expect(p).toContain('<input type="hidden" name="scope" value="wordpress"/>');
    expect(p).toContain('name="scope" value="tistory"');
    expect(p).toContain('name="tistoryBlogUrl"');
    expect(p).toContain('<div class="ds-ph-switch-head">쓰레드<span class="ds-pp-badge ds-pp-badge--off">스위치 꺼짐</span></div>');
    expect(p).toContain('<div class="ds-ph-switch-head">인스타그램<span class="ds-pp-badge ds-pp-badge--ok">켜짐</span></div>');
    expect(p).toContain('href="/admin/distribution/controls"');
  });
  it("스위치를 읽지 못하면 '확인 불가'(꺼짐으로 단정 안 함)", async () => {
    m.readLiveControls.mockResolvedValue({ status: "db_error" });
    const { default: Page } = await import("@/app/admin/publish/settings/page");
    const p = html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })));
    expect(p).toContain('<div class="ds-ph-switch-head">쓰레드<span class="ds-pp-badge ds-pp-badge--off">확인 불가</span></div>');
  });
});

describe("사진 정리 칸(연결 설정)", () => {
  const page = async () => {
    const { default: Page } = await import("@/app/admin/publish/settings/page");
    return html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })));
  };
  it("기본: 세기만, 기록 없음, 지우기는 고를 수 없음, 판 번호 숨은 칸", async () => {
    const p = await page();
    expect(p).toContain('<h2 id="ic-title">사진 정리</h2>');
    expect(p).toContain('<span>지금 방식</span><span class="ds-pp-badge ds-pp-badge--info">세기만</span>');
    expect(p).toContain("아직 실행 기록이 없습니다.");
    expect(p).toContain('<input type="radio" required="" name="mode" checked="" value="count"/>');
    expect(p).toContain('<input type="radio" disabled="" name="mode" value="delete"/>');
    expect(p).not.toMatch(/name="mode" checked="" value="delete"/);
    expect(p).toContain('<input type="hidden" name="expectedVersion" value="1"/>');
    expect(m.getHubImageCleanup).toHaveBeenCalledWith({ actorId: ACTOR });
  });
  it("마지막 실행 숫자(한국 시간, 크기 단위), 지우기 방식이면 아무 칸도 미리 고르지 않음", async () => {
    m.getHubImageCleanup.mockResolvedValue({ ok: true, data: { mode: "delete", version: 5, updatedAt: "2026-12-10T03:00:00Z",
      lastRun: { at: "2026-12-10T19:00:05Z", mode: "count", candidates: 1234, deleted: 0, failed: 0, bytes: 3_250_000 } } });
    const p = await page();
    expect(p).toContain('<span class="ds-pp-badge ds-pp-badge--warn">지우기</span>');
    expect(p).toContain("12월 10일 오후 12:00 바꿈");
    expect(p).toContain("<li>12월 11일 오전 4:00, 세기만 방식</li>");
    expect(p).toContain("<li>찾은 사진 1,234개, 3.1MB</li>");
    expect(p).toContain("<li>지운 사진 0개, 못 지운 사진 0개</li>");
    expect(p).not.toMatch(/name="mode" checked="" value="(count|off)"/);
    expect(p).toContain('name="mode" value="count"/>');
  });
  it("설정을 못 읽으면 경고만, 양식은 없음", async () => {
    m.getHubImageCleanup.mockResolvedValue({ ok: false, code: "NOT_CONFIGURED", message: "서버 설정이 아직 없습니다." });
    const p = await page();
    expect(p).toContain("사진 정리 설정을 읽지 못했습니다");
    expect(p).not.toContain('name="mode"');
  });
});

describe("서버 동작 배선", async () => {
  const A = await import("@/app/admin/publish/actions");
  it("관리자 아니면 아무 함수도 안 부름", async () => {
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    const out = await A.publishAction(S0, fd({ itemId: ITEM, platforms: ["wordpress"] }));
    expect(out).toMatchObject({ tone: "error", message: "승인된 관리자만 처리할 수 있습니다." });
    expect(m.getItem).not.toHaveBeenCalled();
    expect(m.queuePublish).not.toHaveBeenCalled();
  });
  it("발행: 미리보기 없는 곳은 기본값으로 먼저 만들고 queued만(바로 보내기 안 부름), 예약은 한국 시간", async () => {
    m.getItem.mockResolvedValue({ ok: true, data: { item: item(), targets: [target({ platform: "wordpress" })] } });
    m.saveTarget.mockResolvedValue({ ok: true, data: target({ platform: "threads" }) });
    m.queuePublish.mockResolvedValue({ ok: true, data: [] });
    const to = await redirected(A.publishAction(S0, fd({ itemId: ITEM, platforms: ["wordpress", "threads", "tistory"], mode: "schedule", scheduledAt: "2026-12-10T09:00" })));
    expect(m.saveTarget).toHaveBeenCalledTimes(2);
    expect(m.saveTarget.mock.calls[0]?.[0]).toMatchObject({ actorId: ACTOR, itemId: ITEM, platform: "threads", preview: { text: expect.stringContaining("https://example.com/week-3") } });
    expect(m.saveTarget.mock.calls[1]?.[0]).toMatchObject({ platform: "tistory", preview: { images: [{ path: item().images[0]?.path }] } });
    expect(m.queuePublish).toHaveBeenCalledWith({ actorId: ACTOR, itemId: ITEM, platforms: ["wordpress", "threads", "tistory"], scheduledAt: "2026-12-10T09:00:00+09:00" });
    expect(m.runPublishHubTarget).not.toHaveBeenCalled();
    expect(to).toBe(`/admin/publish/${ITEM}?notice=scheduled`);
  });
  it("BLOCKED는 플랫폼 이름별 목록, CONFLICT는 새로 불러오기", async () => {
    m.getItem.mockResolvedValue({ ok: true, data: { item: item(), targets: [target({ platform: "instagram" })] } });
    m.queuePublish.mockResolvedValue({ ok: false, code: "BLOCKED", message: "발행 전에 고칠 것이 있습니다.", blocks: { instagram: [{ code: "IMAGE_REQUIRED", message: "인스타그램은 사진이 1장 이상 있어야 합니다." }] } });
    const out = await A.publishAction(S0, fd({ itemId: ITEM, platforms: ["instagram"], mode: "now" }));
    expect(out).toMatchObject({ tone: "error", message: "발행 전에 고칠 것이 있어 아무 곳도 보내지 않았습니다", blocks: [{ name: "인스타그램", message: "인스타그램은 사진이 1장 이상 있어야 합니다." }] });
    m.cancelTarget.mockResolvedValue({ ok: false, code: "CONFLICT", message: "다른 곳에서 먼저 바뀌었습니다. 새로 불러온 뒤 다시 해 주세요." });
    expect(await A.cancelAction(S0, fd({ itemId: ITEM, targetId: tid(), expectedVersion: "3" }))).toMatchObject({ tone: "warning", reload: true });
  });
  it("다시 보내기 승인은 사유 없으면 서버를 안 부름, 있으면 approve_resend 1회", async () => {
    const t = tid();
    expect(await A.resolveAction(S0, fd({ itemId: ITEM, targetId: t, expectedVersion: "3", action: "approve_resend", reason: "  " }))).toMatchObject({ tone: "error" });
    expect(m.resolveTarget).not.toHaveBeenCalled();
    m.resolveTarget.mockResolvedValue({ ok: true, data: target({}) });
    await redirected(A.resolveAction(S0, fd({ itemId: ITEM, targetId: t, expectedVersion: "3", action: "approve_resend", reason: "쓰레드에 글 없음 확인" })));
    expect(m.resolveTarget).toHaveBeenCalledWith({ actorId: ACTOR, targetId: t, expectedVersion: 3, action: "approve_resend", externalUrl: undefined, reason: "쓰레드에 글 없음 확인" });
  });
  it("미리보기 기본값으로 = 원문 기본값 그대로, 저장 = 고친 칸만 바꾸고 본문·사진은 저장본 유지", async () => {
    const saved = target({ platform: "wordpress", version: 5, preview: { title: "옛 제목", content_html: "<p>저장본</p>", excerpt: "요약", tags: ["a"], images: [{ path: "hub/0123456789abcdef0123456789abcdef.jpg" }], featured_index: 0 } });
    m.getItem.mockResolvedValue({ ok: true, data: { item: item(), targets: [saved] } });
    m.saveTarget.mockResolvedValue({ ok: true, data: saved });
    await redirected(A.savePreviewAction(S0, fd({ itemId: ITEM, platform: "wordpress", expectedVersion: "5", mode: "save", title: "새 제목", excerpt: "새 요약", tags: "몽골, 자전거" })));
    expect(m.saveTarget.mock.calls[0]?.[0]).toMatchObject({ expectedVersion: 5, preview: { title: "새 제목", excerpt: "새 요약", tags: ["몽골", "자전거"], content_html: "<p>저장본</p>", featured_index: 0 } });
    await redirected(A.savePreviewAction(S0, fd({ itemId: ITEM, platform: "wordpress", expectedVersion: "5", mode: "default", title: "무시" })));
    expect(m.saveTarget.mock.calls[1]?.[0].preview).toMatchObject({ title: item().title, content_html: item().bodyHtml, excerpt: item().summary });
  });
  it("워드프레스 확인: 찾으면 주소만 알려 줌(자동으로 적지 않음), 못 찾으면 승인 안내", async () => {
    m.lookupWordpressTarget.mockResolvedValue({ ok: true, post: { id: "41", link: "https://blog.example.com/?p=41" } });
    const t = tid();
    expect(await A.wpCheckAction(S0, fd({ targetId: t }))).toMatchObject({ tone: "info", detail: expect.stringContaining("https://blog.example.com/?p=41") });
    expect(m.resolveTarget).not.toHaveBeenCalled();
    m.lookupWordpressTarget.mockResolvedValue({ ok: true, post: null });
    expect(await A.wpCheckAction(S0, fd({ targetId: t }))).toMatchObject({ tone: "warning" });
  });
  it("비밀번호 실패 안내에 입력값을 싣지 않음", async () => {
    m.saveWordpressPassword.mockResolvedValue({ ok: false, code: "INVALID_INPUT", message: "응용 프로그램 비밀번호는 24자입니다." });
    const out = await A.savePasswordAction(S0, fd({ password: "abcd efgh ijkl secret-value" }));
    expect(JSON.stringify(out)).not.toContain("secret-value");
  });
});

describe("메뉴·CSS", () => {
  it("상단 메뉴: 발행 칸 대신 다섯 채널, 워드프레스는 복원 키트로(12-10 밤), 시안 설명 칸·중복 select 규칙은 옮기지 않음", async () => {
    const { ADMIN_MENU } = await import("@/components/admin/admin-menu-links");
    expect(ADMIN_MENU.slice(0, 6).map((x) => x.label)).toEqual(["콘텐츠 배포", "쓰레드", "인스타", "네이버블로그", "티스토리", "워드프레스"]);
    expect(ADMIN_MENU.find((x) => x.label === "워드프레스")?.href).toBe("/admin/automation/wp");
    expect(ADMIN_MENU.map((x) => x.href as string)).not.toContain("/admin/publish");
    expect(ADMIN_MENU.map((x) => x.label)).not.toContain("발행");
    const css = readFileSync("src/styles/design.css", "utf8");
    expect(css.match(/\.ds-pp-form select \{/g)?.length).toBe(1);
    expect(css).not.toMatch(/.ds-ph-notes*{/);
    expect(css).toContain(".ds-pp-badge--warn { border-color: #ca8a04; background: #fefce8; color: #854d0e; }");
  });
});

describe("사진 정리 방식 바꾸기 배선", async () => {
  const A = await import("@/app/admin/publish/actions");
  it("관리자 아니면 안 부름", async () => {
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    const out = await A.setImageCleanupModeAction(S0, fd({ mode: "off", expectedVersion: "1" }));
    expect(out).toMatchObject({ tone: "error" });
    expect(m.setHubImageCleanupMode).not.toHaveBeenCalled();
  });
  it("지우기와 모르는 값은 서버를 부르지 않고 막음", async () => {
    for (const mode of ["delete", "DELETE", "", "x"]) {
      const out = await A.setImageCleanupModeAction(S0, fd({ mode, expectedVersion: "1" }));
      expect(out).toMatchObject({ tone: "error", message: "이 화면에서는 끔과 세기만 사이만 바꿀 수 있습니다." });
    }
    expect(m.setHubImageCleanupMode).not.toHaveBeenCalled();
  });
  it("끔: 세션 관리자와 판 번호로 부르고 설정 화면으로 cleanup 안내", async () => {
    m.setHubImageCleanupMode.mockResolvedValue({ ok: true, data: { mode: "off", version: 2 } });
    const to = await redirected(A.setImageCleanupModeAction(S0, fd({ mode: "off", expectedVersion: "1" })));
    expect(m.setHubImageCleanupMode).toHaveBeenCalledWith({ actorId: ACTOR, mode: "off", expectedVersion: 1 });
    expect(to).toBe("/admin/publish/settings?notice=cleanup");
  });
  it("판 번호 다르면 새로 불러오기 안내", async () => {
    m.setHubImageCleanupMode.mockResolvedValue({ ok: false, code: "CONFLICT", message: "" });
    const out = await A.setImageCleanupModeAction(S0, fd({ mode: "count", expectedVersion: "1" }));
    expect(out).toMatchObject({ tone: "warning", reload: true });
  });
});
