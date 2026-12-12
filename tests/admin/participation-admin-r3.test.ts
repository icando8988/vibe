/**
 * 참여 관리자 R3(FRONT-PARTICIPATION-ADMIN-R3, 2026-12-09): 회원용 반려 문장, 환불 계좌 보기, 입금 계좌·실거래 스위치, 캠페인 계좌, 꺼짐 안내 조건.
 * Backend 함수와 getViewer·환경 변수는 가짜. 계좌 값은 모두 가짜.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  viewer: {} as Record<string, unknown>,
  env: false,
  listCampaigns: vi.fn(), searchOrders: vi.fn(), rejectReport: vi.fn(), getLiveSwitch: vi.fn(), setLiveSwitch: vi.fn(),
  listBankAccounts: vi.fn(), saveBankAccount: vi.fn(), setCampaignAccount: vi.fn(), getRefundAccount: vi.fn(), revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/lib/env", async (orig) => ({ ...(await orig<object>()), transactionsEnabled: () => m.env }));
vi.mock("@/server/participations/admin-service", () => ({
  listCampaigns: m.listCampaigns, searchOrders: m.searchOrders, rejectReport: m.rejectReport, getLiveSwitch: m.getLiveSwitch, setLiveSwitch: m.setLiveSwitch,
  listBankAccounts: m.listBankAccounts, saveBankAccount: m.saveBankAccount, setCampaignAccount: m.setCampaignAccount, getRefundAccount: m.getRefundAccount,
  verifyPayment: vi.fn(), cancelOrder: vi.fn(), refundStep: vi.fn(), reopenRefund: vi.fn(), recordLatePayment: vi.fn(), closeShortfall: vi.fn(),
}));
vi.mock("@/server/notifications/outbox-service", () => ({ cancelOutboxItem: vi.fn(), retryOutboxItem: vi.fn(), listOutbox: vi.fn(), listResendHolds: vi.fn(), resolveResendHold: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  usePathname: () => "/admin/participation",
}));

const ACTOR = "11111111-1111-4111-8111-111111111111";
const CAMP = "22222222-2222-4222-8222-222222222222";
const ACC1 = "33333333-3333-4333-8333-333333333333";
const ACC2 = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";
const ok = (detail: unknown) => ({ ok: true, replay: false, message: "", order: null, detail });
const DISABLED = { ok: false, code: "TRANSACTIONS_DISABLED", status: 503, message: "꺼짐", order: null, detail: null };
const sw = (on: boolean) => ok({ live_enabled: on, changed_at: "2026-12-09T03:00:00Z", changed_by_name: "운영자", reason: "점검" });
const acc = (over: Record<string, unknown> = {}) => ({
  id: ACC1, bank_name: "가짜은행", account_number: "000-1111-2222-33", holder_name: "가짜예금주", is_default: true, active: true,
  created_at: "2026-12-08T00:00:00Z", updated_at: "2026-12-09T00:00:00Z", open_campaigns: 0, ...over,
});
const accountsOk = (items: unknown[]) => ok({ items, default_id: (items as { is_default: boolean; id: string }[]).find((a) => a.is_default)?.id ?? null });
const camp = (over: Record<string, unknown> = {}) => ({
  id: CAMP, book_title: "사진집", recruitment_status: "open", closes_at: "2026-12-20T09:00:00Z", unit_price_krw: 22000, min_goal_qty: 100,
  goal_basis: "verified", applied_qty: 80, verified_qty: 62, goal_reached: false, recruitment_ended: false, shortfall_candidate: false, todo: 0, problem: 0, counts: {}, ...over,
});
const campaignsOk = (c: unknown[]) => ok({ campaigns: c, totals: {}, notifications_failed: 0, notifications_pending: 0 });
const row = (over: Record<string, unknown> = {}) => ({
  id: ORDER, display_name: "환불회원", quantity: 1, total_krw: 22000, order_status: "cancelled", payment_status: "verified", fulfillment_status: "not_ready",
  refund_status: "requested", expires_at: null, version: 5, created_at: "2026-12-09T01:00:00Z", received_krw: 22000, member_note: null,
  refund: { amount_krw: 22000, status: "requested" }, refundable_krw: 22000, can_reopen_refund: false, can_record_late_payment: false, ...over,
});
const searchOk = (items: unknown[]) => ok({ items, total: items.length, limit: 50, offset: 0, has_more: false, filter: "all", filter_counts: {} });
const html = (s: string) => s.replace(/<!-- -->/g, "");
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const P0 = { seq: 0, tone: null, message: null };
const R0 = { seq: 0, tone: null, message: null, account: null, submittedAt: null };

async function settingsPage(sp: Record<string, string> = {}) {
  const { default: Page } = await import("@/app/admin/participation/settings/page");
  return html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) })));
}
async function ordersPage() {
  const { default: Page } = await import("@/app/admin/participation/campaigns/[campaignId]/page");
  return html(renderToStaticMarkup(await Page({ params: Promise.resolve({ campaignId: CAMP }), searchParams: Promise.resolve({}) })));
}
async function homePage() {
  const { default: Page } = await import("@/app/admin/participation/page");
  return html(renderToStaticMarkup(await Page()));
}

beforeEach(() => {
  m.viewer = { kind: "member", userId: ACTOR, approval: "approved", roles: ["admin"] };
  m.env = false;
  for (const f of Object.values(m)) if (typeof f === "function" && "mockReset" in f) f.mockReset();
  m.getLiveSwitch.mockResolvedValue(sw(false));
  m.listBankAccounts.mockResolvedValue(accountsOk([acc()]));
  m.listCampaigns.mockResolvedValue(campaignsOk([camp()]));
  m.searchOrders.mockResolvedValue(searchOk([row()]));
});

describe("꺼짐 안내는 실제로 꺼졌을 때만", () => {
  it.each([
    [false, false, true, "모두 꺼져"],
    [true, false, true, "DB 스위치가 꺼져"],
    [false, true, true, "배포 설정(환경 변수)이 꺼져"],
    [true, true, false, ""],
  ])("배포 설정 %s, DB %s → 안내 %s", async (env, db, shown, why) => {
    m.env = env;
    m.getLiveSwitch.mockResolvedValue(sw(db));
    for (const page of [await homePage(), await ordersPage()]) {
      expect(page.includes("ds-pp-off")).toBe(shown);
      if (why) expect(page).toContain(why);
    }
  });
  it("DB 스위치를 읽지 못하면 꺼진 것으로 보인다", async () => {
    m.env = true;
    m.getLiveSwitch.mockResolvedValue({ ok: false, code: "INTERNAL", status: 500, message: "x", order: null, detail: null });
    expect(await homePage()).toContain("꺼짐으로 봅니다: DB 스위치를 읽지 못했습니다.");
  });
  it("첫 화면에 설정 화면 링크", async () => {
    expect(await homePage()).toContain('href="/admin/participation/settings">입금 계좌와 실거래 스위치</a>');
  });
});

describe("반려: 회원용 문장", () => {
  it("양식에 사유(운영 기록)와 회원에게 보일 문장(선택 300자) 칸", async () => {
    m.searchOrders.mockResolvedValue(searchOk([row({ order_status: "active", payment_status: "reported", refund_status: "none", refund: null, received_krw: 0 })]));
    const p = await ordersPage();
    expect(p).toContain("운영 기록에만 남고 회원에게 보이지 않음");
    expect(p).toMatch(/<textarea name="memberMessage" maxLength="300"><\/textarea>/);
    expect(p).not.toMatch(/name="memberMessage"[^>]*required/);
  });
  it("서버 동작은 memberMessage를 그대로 넘긴다", async () => {
    m.rejectReport.mockResolvedValue(ok(null));
    const { rejectReportAction } = await import("@/app/admin/participation/actions");
    await expect(rejectReportAction(P0, fd({ campaignId: CAMP, view: "todo", orderId: ORDER, expectedVersion: "4", reason: "통장에 없음", memberMessage: "이름을 확인해 주세요" })))
      .rejects.toMatchObject({ to: `/admin/participation/campaigns/${CAMP}?notice=done` });
    expect(m.rejectReport).toHaveBeenCalledWith({ actorId: ACTOR, orderId: ORDER, expectedVersion: 4, reason: "통장에 없음", memberMessage: "이름을 확인해 주세요" });
  });
});

describe("환불 계좌 보기", () => {
  it.each([["requested", true], ["processing", true], ["completed", false], ["rejected", false], ["none", false]])("환불 %s → 상자 %s", async (st, shown) => {
    m.searchOrders.mockResolvedValue(searchOk([row({ refund_status: st, refund: st === "none" ? null : { amount_krw: 22000, status: st } })]));
    const p = await ordersPage();
    expect(p.includes("<summary>환불 계좌</summary>")).toBe(shown);
    if (shown) {
      expect(p).toContain("볼 때마다 누가 언제 봤는지 기록이 남습니다");
      expect(p).toContain(`<input type="hidden" name="orderId" value="${ORDER}"/>`);
      const start = p.indexOf('<li class="ds-pp-order">');
      const li = p.slice(start, p.indexOf("</li>", start));
      expect(li).toContain("<summary>환불 계좌</summary>");
      expect(li).not.toContain("가짜예금주"); // 누르기 전에는 계좌 없음(입금 계좌는 캠페인 계좌 칸에만)
    }
  });
  it("서버 칸 refund_account_submitted=false면 단추 대신 안내(감사 기록 안 쌓임)", async () => {
    m.searchOrders.mockResolvedValue(searchOk([row({ refund_account_submitted: false })]));
    const p = await ordersPage();
    expect(p).not.toContain("<summary>환불 계좌</summary>");
    expect(p).toContain("회원이 아직 환불 계좌를 적지 않았습니다.");
  });
  it("동작: 세션 actorId로 읽고 계좌는 상태로만, 저장 시각은 한국 시간 글", async () => {
    m.getRefundAccount.mockResolvedValue({ ok: true, replay: false, message: "", order: null,
      detail: { submitted: true, submitted_at: "2026-12-08T05:02:00Z", refund_status: "requested", account: { bank_name: "가짜은행", account_number: "9999-00", holder_name: "가짜회원" } } });
    const { viewRefundAccountAction } = await import("@/app/admin/participation/actions");
    const s = await viewRefundAccountAction(R0, fd({ orderId: ORDER, actorId: "99999999-9999-4999-8999-999999999999" }));
    expect(m.getRefundAccount).toHaveBeenCalledWith({ actorId: ACTOR, orderId: ORDER });
    expect(s).toEqual({ seq: 1, tone: null, message: null, account: { bankName: "가짜은행", accountNumber: "9999-00", holderName: "가짜회원" }, submittedAt: "2026-12-08 14:02 KST" });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });
  it("동작: 안 적음·실패·꺼짐·관리자 아님", async () => {
    const { viewRefundAccountAction } = await import("@/app/admin/participation/actions");
    m.getRefundAccount.mockResolvedValue(ok({ submitted: false, refund_status: "requested" }));
    expect(await viewRefundAccountAction(R0, fd({ orderId: ORDER }))).toMatchObject({ tone: "warning", message: "회원이 아직 환불 계좌를 적지 않았습니다.", account: null });
    m.getRefundAccount.mockResolvedValue({ ok: false, code: "NOT_CONFIGURED", status: 503, message: "환불 계좌를 읽을 수 없습니다. 회원에게 다시 적어 달라고 안내해 주세요.", order: null, detail: null });
    expect(await viewRefundAccountAction(R0, fd({ orderId: ORDER }))).toMatchObject({ tone: "error", message: "환불 계좌를 읽을 수 없습니다. 회원에게 다시 적어 달라고 안내해 주세요.", account: null });
    m.getRefundAccount.mockResolvedValue(DISABLED);
    expect(await viewRefundAccountAction(R0, fd({ orderId: ORDER }))).toMatchObject({ tone: "warning", account: null });
    m.viewer = { kind: "member", userId: ACTOR, approval: "approved", roles: ["member"] };
    m.getRefundAccount.mockClear();
    expect(await viewRefundAccountAction(R0, fd({ orderId: ORDER }))).toMatchObject({ tone: "error", account: null });
    expect(m.getRefundAccount).not.toHaveBeenCalled();
  });
});

describe("입금 계좌와 실거래 스위치 화면", () => {
  it("배포 설정 꺼짐 + DB 꺼짐: 켜기 상자 대신 잠긴 단추와 안내(양식 없음)", async () => {
    const p = await settingsPage();
    expect(p).toContain("<h1>입금 계좌와 실거래 스위치</h1>");
    expect(p).toContain("<strong>꺼짐: 배포 설정과 DB 스위치가 모두 꺼져 있습니다.</strong>");
    expect(p).toContain("<strong>배포 설정이 꺼져 있어 켤 수 없습니다.</strong>");
    expect(p).toMatch(/<button class="ds-button ds-button--secondary" type="button" disabled="">DB 스위치 켜기<\/button>/);
    expect(p).not.toContain("<summary>DB 스위치 켜기</summary>");
    expect(p).not.toContain("ownerApproved");
    expect(p).not.toContain('name="enabled" value="on"');
  });
  it("배포 설정 켜짐 + DB 꺼짐: 켜기 상자(주인님 승인 확인 칸 required)", async () => {
    m.env = true;
    const p = await settingsPage();
    expect(p).toContain("<summary>DB 스위치 켜기</summary>");
    const own = p.match(/<label class="ds-pp-check"><input ([^>]*)\/> <span>주인님 승인을 받고 켭니다.<\/span><\/label>/)?.[1] ?? "";
    for (const a of [/type="checkbox"/, /name="ownerApproved"/, /required=""/]) expect(own).toMatch(a);
    expect(p).toContain('<input type="hidden" name="enabled" value="on"/>');
    expect(p).not.toContain("켤 수 없습니다");
  });
  it("배포 설정 꺼짐 + DB 켜짐: 끄기는 그대로 가능", async () => {
    m.getLiveSwitch.mockResolvedValue(sw(true));
    const p = await settingsPage();
    expect(p).toContain("<summary>DB 스위치 끄기</summary>");
    expect(p).toContain("꺼짐: DB 스위치는 켜져 있지만 배포 설정(환경 변수)이 꺼져 있습니다.");
  });
  it("배포 설정 꺼짐 + DB 못 읽음 문장", async () => {
    m.getLiveSwitch.mockResolvedValue({ ok: false, code: "INTERNAL", status: 500, message: "x", order: null, detail: null });
    expect(await settingsPage()).toContain("<strong>꺼짐: 배포 설정이 꺼져 있고 DB 스위치도 읽지 못했습니다.</strong>");
  });
  it("켜진 DB면 끄기 상자(승인 칸 없음), 기본 계좌 없으면 켜기 상자에 경고", async () => {
    m.getLiveSwitch.mockResolvedValue(sw(true));
    m.env = true;
    let p = await settingsPage();
    expect(p).toContain("<summary>DB 스위치 끄기</summary>");
    expect(p).not.toContain("ownerApproved");
    expect(p).toContain("켜짐: 회원이 신청하고 입금 알림을 보낼 수 있습니다.");
    m.getLiveSwitch.mockResolvedValue(sw(false));
    m.listBankAccounts.mockResolvedValue(accountsOk([acc({ is_default: false })]));
    p = await settingsPage();
    expect(p).toContain("사용 중인 사이트 기본 계좌가 없습니다.");
  });
  it("계좌 목록: 전체 번호, 기본·쉬는 중 딱지, 진행 중 캠페인 수, 고치기 양식 기본값", async () => {
    m.listBankAccounts.mockResolvedValue(accountsOk([acc({ open_campaigns: 2 }), acc({ id: ACC2, bank_name: "두번째은행", account_number: "111-22", is_default: false, active: false })]));
    const p = await settingsPage();
    expect(p).toContain('<p class="ds-pp-account-number">000-1111-2222-33</p>');
    expect(p).toContain("사이트 기본");
    expect(p).toContain("쉬는 중");
    expect(p).toContain("진행 중 캠페인 2곳이 이 계좌를 씁니다.");
    expect(p).toContain(`<input type="hidden" name="accountId" value="${ACC2}"/>`);
    const inputs = [...p.matchAll(/<input [^>]*name="accountNumber"[^>]*>/g)].map((x) => x[0]);
    expect(inputs.some((t) => /inputMode="numeric"/i.test(t) && /value="111-22"/.test(t))).toBe(true);
    expect(p).toContain("<summary>계좌 더하기</summary>");
  });
  it("DB 스위치 못 읽음·계좌 실패는 오류 상자", async () => {
    m.getLiveSwitch.mockResolvedValue({ ok: false, code: "FORBIDDEN", status: 403, message: "x", order: null, detail: null });
    m.listBankAccounts.mockResolvedValue({ ok: false, code: "FORBIDDEN", status: 403, message: "승인된 관리자만 볼 수 있습니다.", order: null, detail: null });
    const p = await settingsPage();
    expect(p).toContain("DB 스위치를 읽지 못했습니다");
    expect(p).not.toContain("<summary>DB 스위치 켜기</summary>");
    expect(p).toContain("입금 계좌를 불러오지 못했습니다");
  });
  it("관리자 아니면 화면 대신 안내, 서버 함수 안 부름", async () => {
    m.viewer = { kind: "member", userId: ACTOR, approval: "approved", roles: ["member"] };
    const p = await settingsPage();
    expect(p).toContain("승인된 관리자만 이용할 수 있습니다");
    expect(m.listBankAccounts).not.toHaveBeenCalled();
  });
});

describe("설정 서버 동작", () => {
  it("켜기는 배포 설정이 꺼져 있으면 승인 칸이 있어도 보내지 않음", async () => {
    const { setLiveSwitchAction } = await import("@/app/admin/participation/actions");
    expect(await setLiveSwitchAction(P0, fd({ enabled: "on", ownerApproved: "on", reason: "오픈" }))).toMatchObject({ tone: "error", message: "배포 설정이 꺼져 있어 켤 수 없습니다." });
    expect(m.setLiveSwitch).not.toHaveBeenCalled();
  });
  it("켜기는 승인 확인 칸 없으면 보내지 않음, 있으면 세션 actorId로", async () => {
    m.env = true;
    const { setLiveSwitchAction } = await import("@/app/admin/participation/actions");
    expect(await setLiveSwitchAction(P0, fd({ enabled: "on", reason: "오픈" }))).toMatchObject({ tone: "error", message: "주인님 승인을 받았는지 확인해 주세요." });
    expect(m.setLiveSwitch).not.toHaveBeenCalled();
    m.setLiveSwitch.mockResolvedValue(ok({ live_enabled: true }));
    await expect(setLiveSwitchAction(P0, fd({ enabled: "on", ownerApproved: "on", reason: "오픈" }))).rejects.toMatchObject({ to: "/admin/participation/settings?notice=done" });
    expect(m.setLiveSwitch).toHaveBeenCalledWith({ actorId: ACTOR, enabled: true, reason: "오픈" });
  });
  it("끄기는 확인 칸 없이 바로, 이상한 값은 거절", async () => {
    const { setLiveSwitchAction } = await import("@/app/admin/participation/actions");
    m.setLiveSwitch.mockResolvedValue(ok({ live_enabled: false }));
    await expect(setLiveSwitchAction(P0, fd({ enabled: "off", reason: "사고" }))).rejects.toMatchObject({ to: "/admin/participation/settings?notice=done" });
    expect(m.setLiveSwitch).toHaveBeenCalledWith({ actorId: ACTOR, enabled: false, reason: "사고" });
    m.setLiveSwitch.mockClear();
    expect(await setLiveSwitchAction(P0, fd({ enabled: "yes", reason: "x" }))).toMatchObject({ tone: "error" });
    expect(m.setLiveSwitch).not.toHaveBeenCalled();
  });
  it("계좌 저장: 새 계좌는 id null, 체크 칸은 on일 때만 참, 서버 거절 문장 그대로", async () => {
    const { saveBankAccountAction } = await import("@/app/admin/participation/actions");
    m.saveBankAccount.mockResolvedValue({ ok: false, code: "CONFLICT", status: 409, message: "이 계좌를 쓰는 진행 중 캠페인이 있습니다. 캠페인 계좌를 먼저 바꿔 주세요.", order: null, detail: null });
    const s = await saveBankAccountAction(P0, fd({ accountId: "", bankName: "가짜은행", accountNumber: "000 1111", holderName: "가짜", active: "on", reason: "새 통장" }));
    expect(m.saveBankAccount).toHaveBeenCalledWith({ actorId: ACTOR, id: null, bankName: "가짜은행", accountNumber: "000 1111", holderName: "가짜", isDefault: false, active: true, reason: "새 통장" });
    expect(s).toEqual({ seq: 1, tone: "error", message: "이 계좌를 쓰는 진행 중 캠페인이 있습니다. 캠페인 계좌를 먼저 바꿔 주세요." });
    expect(JSON.stringify(s)).not.toContain("000 1111");
  });
  it("캠페인 계좌: 비우면 null(사이트 기본), 이상한 값은 거절, 성공하면 캠페인 화면으로", async () => {
    const { setCampaignAccountAction } = await import("@/app/admin/participation/actions");
    expect(await setCampaignAccountAction(P0, fd({ campaignId: CAMP, view: "todo", accountId: "abc", reason: "x" }))).toMatchObject({ tone: "error" });
    expect(m.setCampaignAccount).not.toHaveBeenCalled();
    m.setCampaignAccount.mockResolvedValue(ok({}));
    await expect(setCampaignAccountAction(P0, fd({ campaignId: CAMP, view: "todo", accountId: "", reason: "기본으로" }))).rejects.toMatchObject({ to: `/admin/participation/campaigns/${CAMP}?notice=done` });
    expect(m.setCampaignAccount).toHaveBeenCalledWith({ actorId: ACTOR, campaignId: CAMP, accountId: null, reason: "기본으로" });
  });
});

describe("캠페인 화면 입금 계좌 칸", () => {
  it("서버 칸이 없으면 모른다고 안내, 고르기에 사이트 기본 + 사용 중 계좌", async () => {
    m.listBankAccounts.mockResolvedValue(accountsOk([acc(), acc({ id: ACC2, bank_name: "쉼은행", is_default: false, active: false })]));
    const p = await ordersPage();
    expect(p).toContain("지금 정해진 계좌는 목록에서 확인할 수 없습니다");
    expect(p).toContain('<option value="" selected="">사이트 기본 계좌</option>');
    expect(p).toContain(`<option value="${ACC1}">가짜은행 000-1111-2222-33 가짜예금주</option>`);
    expect(p).not.toContain("쉼은행");
  });
  it.each([
    [null, "사이트 기본 계좌를 씁니다: 가짜은행 000-1111-2222-33 가짜예금주."],
    [ACC2, "이 캠페인에 정한 계좌: 두번째은행 111-22 가짜예금주 (쉬는 중이라 회원에게 보이지 않습니다)."],
  ])("서버 칸 payment_account_id=%s", async (id, text) => {
    m.listCampaigns.mockResolvedValue(campaignsOk([camp({ payment_account_id: id })]));
    m.listBankAccounts.mockResolvedValue(accountsOk([acc(), acc({ id: ACC2, bank_name: "두번째은행", account_number: "111-22", is_default: false, active: false })]));
    const p = await ordersPage();
    expect(p).toContain(text);
    if (id) expect(p).toContain(`<option value="${ACC2}" selected="">두번째은행 111-22 가짜예금주 (쉬는 중)</option>`);
  });
  it("계좌 목록 실패면 바꾸기 상자 없음", async () => {
    m.listBankAccounts.mockResolvedValue({ ok: false, code: "INTERNAL", status: 500, message: "x", order: null, detail: null });
    const p = await ordersPage();
    expect(p).not.toContain("<summary>입금 계좌 바꾸기</summary>");
    expect(p).toContain("입금 계좌 목록을 불러오지 못해 바꿀 수 없습니다.");
  });
});
