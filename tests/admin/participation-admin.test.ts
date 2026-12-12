/**
 * 참여·입금·환불 관리자 화면(FRONT-ADMIN-PARTICIPATION R2, 2026-12-09). 세 화면을 실제로 그리고 서버 동작 배선을 확인한다.
 * Backend 함수(admin-service·outbox-service)와 getViewer는 가짜로 바꾼다. 숫자는 서버 값 그대로, 단추 조건은 서버 SQL·can_* 칸 기준.
 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  viewer: { kind: "member", userId: "11111111-1111-4111-8111-111111111111", approval: "approved", roles: ["admin"] } as Record<string, unknown>,
  listCampaigns: vi.fn(),
  searchOrders: vi.fn(),
  listOutbox: vi.fn(),
  verifyPayment: vi.fn(),
  rejectReport: vi.fn(),
  cancelOrder: vi.fn(),
  refundStep: vi.fn(),
  reopenRefund: vi.fn(),
  recordLatePayment: vi.fn(),
  closeShortfall: vi.fn(),
  cancelOutboxItem: vi.fn(),
  retryOutboxItem: vi.fn(),
  listResendHolds: vi.fn(),
  resolveResendHold: vi.fn(),
  revalidatePath: vi.fn(),
  // ADMIN-R3 설정 함수(기본: DB 스위치 꺼짐, 계좌 없음)
  getLiveSwitch: vi.fn(),
  listBankAccounts: vi.fn(),
  getRefundAccount: vi.fn(),
  setLiveSwitch: vi.fn(),
  saveBankAccount: vi.fn(),
  setCampaignAccount: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/server/participations/admin-service", () => ({
  listCampaigns: m.listCampaigns, searchOrders: m.searchOrders, verifyPayment: m.verifyPayment, rejectReport: m.rejectReport,
  cancelOrder: m.cancelOrder, refundStep: m.refundStep, reopenRefund: m.reopenRefund, recordLatePayment: m.recordLatePayment, closeShortfall: m.closeShortfall,
  getLiveSwitch: m.getLiveSwitch, listBankAccounts: m.listBankAccounts, getRefundAccount: m.getRefundAccount, setLiveSwitch: m.setLiveSwitch,
  saveBankAccount: m.saveBankAccount, setCampaignAccount: m.setCampaignAccount,
}));
vi.mock("@/server/notifications/outbox-service", () => ({
  listOutbox: m.listOutbox, cancelOutboxItem: m.cancelOutboxItem, retryOutboxItem: m.retryOutboxItem, listResendHolds: m.listResendHolds, resolveResendHold: m.resolveResendHold,
}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  usePathname: () => "/admin/participation",
}));

const ACTOR = "11111111-1111-4111-8111-111111111111";
const CAMP = "22222222-2222-4222-8222-222222222222";
const DISABLED = { ok: false, code: "TRANSACTIONS_DISABLED", status: 503, message: "지금은 신청을 받지 않습니다. 참여 정책과 인증이 준비되면 안내합니다.", order: null, detail: null };
const ok = (detail: unknown) => ({ ok: true, replay: false, message: "", order: null, detail });
let n = 0;
const row = (over: Record<string, unknown>) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, user_id: "u", display_name: "회원", quantity: 2, total_krw: 44000,
  order_status: "active", payment_status: "unpaid", fulfillment_status: "not_ready", refund_status: "none",
  expires_at: "2026-12-12T01:12:00Z", version: 3, created_at: "2026-12-09T01:12:00Z", received_krw: 0, member_note: null, refund: null,
  campaign_id: CAMP, book_title: "사진집", has_rejected_refund: false, refunded_krw: 0, refundable_krw: 0, can_reopen_refund: false, can_record_late_payment: false, ...over,
});
const NINE = () => [
  row({ display_name: "확인요청", payment_status: "reported", member_note: "오전에 보냈어요" }),
  row({ display_name: "금액다름", payment_status: "mismatch", received_krw: 40000 }),
  row({ display_name: "입금전" }),
  row({ display_name: "취소요청", order_status: "cancellation_requested", payment_status: "verified", received_krw: 44000 }),
  row({ display_name: "환불접수", order_status: "cancelled", payment_status: "verified", received_krw: 66000, refund_status: "requested", refund: { id: "r1", amount_krw: 66000, status: "requested" } }),
  row({ display_name: "환불진행", order_status: "cancelled", payment_status: "verified", received_krw: 22000, refund_status: "processing", refund: { id: "r2", amount_krw: 22000, status: "processing" } }),
  row({ display_name: "환불반려", order_status: "cancelled", payment_status: "verified", received_krw: 44000, refund_status: "rejected", refund: { id: "r3", amount_krw: 44000, status: "rejected" }, has_rejected_refund: true, refundable_krw: 44000, can_reopen_refund: true, can_record_late_payment: true }),
  row({ display_name: "환불끝", order_status: "cancelled", payment_status: "verified", received_krw: 22000, refund_status: "completed", refund: { id: "r4", amount_krw: 22000, status: "completed" }, can_record_late_payment: true }),
  row({ display_name: "기한지남", order_status: "expired" }),
];
const COUNTS = { all: 10, todo: 4, problem: 3, unpaid: 1, verified: 5, cancelled: 5, refund: 4 };
const searchOk = (items: unknown[], extra: Record<string, unknown> = {}) => ok({ items, total: items.length, limit: 50, offset: 0, has_more: false, filter: "all", filter_counts: COUNTS, ...extra });
const camp = (over: Record<string, unknown> = {}) => ({
  id: CAMP, book_id: "b", book_title: "작심천일 사진집 1권", recruitment_status: "open", review_status: "approved", opens_at: null,
  closes_at: "2026-12-20T09:00:00Z", payment_deadline_at: null, unit_price_krw: 22000, shipping_fee_krw: 0, min_goal_qty: 100, max_qty: 300,
  goal_basis: "verified", goal_first_reached_at: null, applied_qty: 80, verified_qty: 62, remaining_qty: 220, goal_reached: false,
  recruitment_ended: false, shortfall_candidate: false, todo: 4, problem: 2,
  counts: { orders_total: 10, awaiting_payment: 1, payment_reported: 1, verified: 5, mismatch: 2, cancellation_requested: 1, cancelled: 4, expired: 1, refund_requested: 1, refund_processing: 1, refund_completed: 1, refund_rejected: 1 },
  ...over,
});
const campaignsOk = (campaigns: unknown[], extra: Record<string, unknown> = {}) => ok({
  campaigns,
  totals: { campaigns: campaigns.length, todo: 4, problem: 2, payment_reported: 1, cancellation_requested: 1, refund_open: 2, shortfall_candidates: 0 },
  notifications_failed: 0, notifications_pending: 3, ...extra,
});
const html = (s: string) => s.replace(/<!-- -->/g, "");

async function ordersPage(sp: Record<string, string> = {}) {
  const { default: Page } = await import("@/app/admin/participation/campaigns/[campaignId]/page");
  return html(renderToStaticMarkup(await Page({ params: Promise.resolve({ campaignId: CAMP }), searchParams: Promise.resolve(sp) })));
}
/** 신청 한 줄(li)을 이름으로 찾는다 */
function rowOf(page: string, name: string) {
  const items = page.split('<li class="ds-pp-order">').slice(1);
  const hit = items.find((x) => x.includes(`<strong>${name}</strong>`));
  if (!hit) throw new Error(`줄 없음 ${name}`);
  return hit.slice(0, hit.indexOf("</li>"));
}
const summaries = (s: string) => [...s.matchAll(/<summary>([^<]+)<\/summary>/g)].map((x) => x[1]);
const statsOf = (s: string) => [...s.matchAll(/<b>([\d,]+)<\/b><span>([^<]+)<\/span>/g)].map((x) => `${x[2]} ${x[1]}`);
const chipsOf = (s: string) => [...s.matchAll(/<a (aria-current="page" )?href="[^"]+">([^<]+)<small>(\d+)<\/small>/g)].map((x) => `${x[1] ? "*" : ""}${x[2]}${x[3]}`);

beforeEach(() => {
  m.viewer = { kind: "member", userId: ACTOR, approval: "approved", roles: ["admin"] };
  for (const f of Object.values(m)) if (typeof f === "function" && "mockReset" in f) f.mockReset();
  m.listCampaigns.mockResolvedValue(campaignsOk([camp()]));
  m.searchOrders.mockResolvedValue(searchOk(NINE()));
  m.getLiveSwitch.mockResolvedValue({ ok: true, replay: false, message: "", order: null, detail: { live_enabled: false, changed_at: null, changed_by_name: null, reason: null } });
  m.listBankAccounts.mockResolvedValue({ ok: true, replay: false, message: "", order: null, detail: { items: [], default_id: null } });
  m.listResendHolds.mockResolvedValue({ ok: true, replay: false, message: "", order: null, detail: { items: [] } }); // 12-12 보류 없음이 기본
});

describe("관리자 확인", () => {
  it.each([
    [{ kind: "anonymous", reason: "not_signed_in" }, true],
    [{ kind: "member", userId: "x", approval: "pending", roles: ["admin"] }, false],
    [{ kind: "member", userId: "x", approval: "approved", roles: ["member"] }, false],
  ])("승인 관리자가 아니면 서버 함수를 부르지 않고 안내만(%o)", async (viewer, login) => {
    m.viewer = viewer;
    const page = await ordersPage();
    expect(page).toContain("승인된 관리자만 이용할 수 있습니다");
    expect(page.includes('href="/login?returnTo=')).toBe(login);
    expect(m.searchOrders).not.toHaveBeenCalled();
    expect(m.listCampaigns).not.toHaveBeenCalled();
  });
  it("캠페인 번호가 UUID가 아니면 없는 화면", async () => {
    const { default: Page } = await import("@/app/admin/participation/campaigns/[campaignId]/page");
    await expect(Page({ params: Promise.resolve({ campaignId: "abc" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  });
  it("목록에 없는 캠페인(직접 판매 아님 등)은 없는 화면", async () => {
    m.listCampaigns.mockResolvedValue(campaignsOk([]));
    await expect(ordersPage()).rejects.toThrow("NOT_FOUND");
  });
});

describe("신청·입금 화면", () => {
  it("searchOrders는 세션 actorId·캠페인·칩·50건씩, 기본 칩은 처리할 일", async () => {
    await ordersPage();
    expect(m.searchOrders).toHaveBeenCalledWith({ actorId: ACTOR, campaignId: CAMP, filter: "todo", limit: 50, offset: 0 });
    expect(m.listCampaigns).toHaveBeenCalledWith({ actorId: ACTOR });
    await ordersPage({ view: "problem", page: "3" });
    expect(m.searchOrders).toHaveBeenLastCalledWith({ actorId: ACTOR, campaignId: CAMP, filter: "problem", limit: 50, offset: 100 });
    await ordersPage({ view: "drop", page: "x" });
    expect(m.searchOrders).toHaveBeenLastCalledWith({ actorId: ACTOR, campaignId: CAMP, filter: "todo", limit: 50, offset: 0 });
  });

  it("캠페인 이름·목표·마감과 현황 7칸·칩 숫자는 서버 값 그대로", async () => {
    const page = await ordersPage({ view: "all" });
    expect(page).toContain("<h2>작심천일 사진집 1권</h2><p>모집 중 · 마감 2026-12-20 18:00 KST · 1권 22,000원</p>");
    expect(page).toContain("<strong>입금 확인 62권</strong> / 목표 100권");
    expect(page).toContain("(목표는 입금이 확인된 수량으로 셉니다)");
    expect(page).toContain('aria-valuenow="62"');
    expect(statsOf(page)).toEqual(["전체 신청 10", "입금 전 1", "입금 확인 요청 1", "금액 다름 2", "입금 확인 5", "환불 처리 중 2", "취소·기한 지남 5"]);
    expect(chipsOf(page)).toEqual(["처리할 일4", "문제3", "*전체10", "입금 전1", "입금 확인5", "취소·기한 지남5", "환불4"]);
  });

  it("실거래 꺼짐: 쉬운 말 안내, 빈 목록 안내, 오류 상자·숫자 없음", async () => {
    m.listCampaigns.mockResolvedValue(DISABLED);
    m.searchOrders.mockResolvedValue(DISABLED);
    const page = await ordersPage({ view: "all" });
    expect(page).toContain("지금은 실제 돈을 받지 않습니다");
    expect(page).toContain("지금은 처리할 수 없습니다. 실거래가 꺼져 있어 기록은 바뀌지 않았습니다.&quot; 안내만 나옵니다.");
    expect(page).toContain("실거래가 꺼져 있어 보일 신청이 없습니다.");
    expect(page).not.toContain("불러오지 못했습니다");
    expect(page).not.toContain("<small>");
    expect(page).toContain('<div class="ds-container ds-section app-prose ds-pp-page">');
    expect(page).toContain('<p class="ds-pp-crumb"><a href="/admin/participation">참여·입금</a> › 신청·입금</p><h1>신청·입금</h1>');
  });

  it("상태 9가지의 처리 상자(서버 조건, 반려 취소·늦게 온 돈은 can_* 칸)", async () => {
    const page = await ordersPage({ view: "all" });
    const expectRow = (name: string, acts: string[]) => { const r = rowOf(page, name); expect(summaries(r)).toEqual(acts); return r; };
    const asked = expectRow("확인요청", ["입금 확인", "입금 내역 없음"]);
    expect(asked).toContain("회원 메모: 오전에 보냈어요");
    expect(asked).toContain("입금했다고 알림 상태라 바로 취소할 수 없습니다.");
    expect(asked).toContain("들어온 돈이 없으면 기록하지 마세요. &quot;입금 내역 없음&quot;으로 처리합니다.");
    expect(expectRow("금액다름", ["추가 입금 기록", "취소하고 환불 접수"])).toContain('<span class="ds-pp-diff">4,000원 모자람</span>');
    expect(expectRow("입금전", ["입금 확인", "신청 취소"])).toContain("(1원 이상)");
    expectRow("취소요청", ["취소 승인하고 환불 접수"]);
    expectRow("환불접수", ["환불 진행 시작", "환불 반려", "환불 계좌"]);
    expectRow("환불진행", ["환불 끝 기록", "환불 반려", "환불 계좌"]);
    expect(expectRow("환불반려", ["반려 취소하고 다시 접수", "환불 뒤 늦게 온 돈 기록"])).toContain("남은 돌려줄 돈은 44,000원입니다.");
    expectRow("환불끝", ["환불 뒤 늦게 온 돈 기록"]);
    expect(expectRow("기한지남", ["늦게 온 돈 기록"])).toContain("닫힌 신청이라 &quot;금액 다름&quot;으로만 기록됩니다.");
    expect(page).not.toContain("ds-pp-later");
  });

  it("서버 칸이 거짓이면 반려라도 다시 접수 단추 없음, 받은 돈 0원 금액 다름은 환불 없이 취소, 닫힌 0원은 환불 접수 없음", async () => {
    m.searchOrders.mockResolvedValue(searchOk([
      row({ display_name: "반려끝남", order_status: "cancelled", payment_status: "verified", received_krw: 44000, refund_status: "rejected" }),
      row({ display_name: "영원다름", payment_status: "mismatch", received_krw: 0 }),
      row({ display_name: "늦은돈", order_status: "cancelled", payment_status: "mismatch", received_krw: 10000 }),
      row({ display_name: "닫힌영원", order_status: "cancelled", payment_status: "mismatch", received_krw: 0 }),
      row({ display_name: "보냄", payment_status: "verified", received_krw: 44000, fulfillment_status: "shipped" }),
    ]));
    const page = await ordersPage({ view: "all" });
    expect(summaries(rowOf(page, "반려끝남"))).toEqual([]);
    expect(summaries(rowOf(page, "영원다름"))).toEqual(["추가 입금 기록", "신청 취소"]);
    expect(summaries(rowOf(page, "늦은돈"))).toEqual(["늦게 온 돈 기록", "늦게 온 돈 환불 접수"]);
    expect(summaries(rowOf(page, "닫힌영원"))).toEqual(["늦게 온 돈 기록"]);
    expect(rowOf(page, "보냄")).toContain("이미 보냈거나 전달한 주문이라 취소할 수 없습니다.");
    expect(rowOf(page, "보냄")).toContain("배송 보냄");
  });

  it("처리 양식의 숨은 칸: campaignId·view·orderId·expectedVersion, 환불은 step, actorId 없음", async () => {
    const r = rowOf(await ordersPage({ view: "all" }), "환불진행");
    expect(r).toContain(`name="campaignId" value="${CAMP}"`);
    expect(r).toContain('name="view" value="all"');
    expect(r).toContain('name="expectedVersion" value="3"');
    expect(r).toContain('name="step" value="complete"');
    expect(r).toMatch(/<input type="text" maxLength="100"[^>]*required="" name="payoutRef"\/>/);
    expect(r).not.toMatch(/name="(actorId|userId)"/);
  });

  it("쪽 넘김: 다음이 있으면 다음 링크, 2쪽부터 이전 링크(칩 유지)", async () => {
    m.searchOrders.mockResolvedValue(searchOk(NINE(), { total: 120, has_more: true }));
    const page = await ordersPage({ view: "refund", page: "2" });
    expect(page).toContain('<nav class="ds-pp-pages" aria-label="신청 목록 쪽"><p>51~59번째 / 모두 120건</p>');
    expect(page).toContain(`href="/admin/participation/campaigns/${CAMP}?view=refund"`);
    expect(page).toContain(`href="/admin/participation/campaigns/${CAMP}?view=refund&amp;page=3">다음 50건`);
    m.searchOrders.mockResolvedValue(searchOk(NINE()));
    expect(await ordersPage()).not.toContain("ds-pp-pages");
  });

  it("미달 전액 환불: 서버 후보일 때만 상자, 아니면 한 줄 안내", async () => {
    expect(await ordersPage()).toContain("여기에 &quot;목표 미달 전액 환불&quot;이 나옵니다.");
    m.listCampaigns.mockResolvedValue(campaignsOk([camp({ shortfall_candidate: true, recruitment_ended: true })]));
    const page = await ordersPage({ notice: "done" });
    expect(page).toContain("<summary>미달 전액 환불 열기</summary>");
    expect(page).toContain("확인 요청 1건이 남아 있습니다. 먼저 처리해야 실행됩니다.");
    expect(page).toContain("목표 미달");
    expect(page).toContain("처리했습니다");
  });

  it("다른 실패는 서버 안내를 오류 상자로", async () => {
    m.searchOrders.mockResolvedValue({ ok: false, code: "INVALID_INPUT", status: 400, message: "거르기 이름이 올바르지 않습니다.", order: null, detail: null });
    const page = await ordersPage();
    expect(page).toContain("신청 목록을 불러오지 못했습니다");
    expect(page).toContain("거르기 이름이 올바르지 않습니다.");
  });
});

describe("첫 화면", () => {
  async function home() {
    const { default: Page } = await import("@/app/admin/participation/page");
    return html(renderToStaticMarkup(await Page()));
  }
  it("사진 띠(사진 위 글 없음), 오늘 처리할 일 숫자와 캠페인 카드(서버 값)", async () => {
    m.listCampaigns.mockResolvedValue(campaignsOk([camp(), camp({ id: "33333333-3333-4333-8333-333333333333", book_title: "엽서 묶음", min_goal_qty: null, shortfall_candidate: true, counts: {} })], { notifications_failed: 2 }));
    const page = await home();
    expect(page).toContain('<section class="ds-admin-band" aria-labelledby="page-title">');
    expect(page).toMatch(/<img class="ds-admin-band-media"[^>]*alt=""/);
    expect(statsOf(page)).toEqual(["입금 확인 요청 1", "취소 요청 1", "환불 처리 중 2", "문제(금액 다름·환불 반려) 2", "미달 환불 후보 0", "실패한 알림 2", "캠페인 2"]);
    expect(page).toContain("마감이 가까운 캠페인부터 보입니다.");
    expect(page).toContain('href="/admin/participation/outbox?status=failed">실패한 알림 2건 보기');
    const cards = page.split('<article class="ds-pp-camp"').slice(1);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain("모집 중 · 마감 2026-12-20 18:00 KST · 1권 22,000원");
    expect([...cards[0]!.matchAll(/ds-pp-badge[^"]*">([^<]+)</g)].map((x) => x[1])).toEqual(["확인 요청 1", "취소 요청 1", "금액 다름 2", "환불 2", "환불 반려 1"]);
    expect(cards[0]).toContain(`href="/admin/participation/campaigns/${CAMP}">신청·입금 보기`);
    expect(cards[1]).toContain("목표 수량이 정해지지 않았습니다.");
    expect(cards[1]).toContain('<span class="ds-pp-badge ds-pp-badge--bad">미달 전액 환불 필요</span>');
  });
  it("실거래 꺼짐: 숫자·카드 없이 안내", async () => {
    m.listCampaigns.mockResolvedValue(DISABLED);
    const page = await home();
    expect(page).toContain("지금은 실제 돈을 받지 않습니다");
    expect(page).not.toContain("ds-pp-stats");
    expect(page).toContain("실거래가 꺼져 있어 보일 캠페인이 없습니다.");
    expect(page).toContain('href="/admin/participation/outbox">알림 대기열 보기');
  });
});

describe("알림 대기열", () => {
  async function outbox(status?: string) {
    const { default: Page } = await import("@/app/admin/participation/outbox/page");
    return html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ status }) })));
  }
  it("목록·상태 칩, 보낼 차례는 취소 상자, 실패는 다시 보내기 상자", async () => {
    m.listOutbox.mockResolvedValue(ok({
      items: [
        { id: "a1", seq: 1042, kind: "admin.payment_reported", audience: "admins", recipient_name: null, order_id: "o1", campaign_id: CAMP, status: "pending", created_at: "2026-12-09T01:14:00Z", cancel_reason: null, resend_hold_at: null },
        { id: "a2", seq: 1039, kind: "member.payment_mismatch", audience: "member", recipient_name: "박서윤", order_id: "o2", campaign_id: CAMP, status: "failed", created_at: "2026-12-09T00:05:00Z", cancel_reason: null, resend_hold_at: null },
      ],
      counts: { pending: 14, sent: 0, failed: 1, cancelled: 2 },
    }));
    const page = await outbox("all");
    expect(m.listOutbox).toHaveBeenCalledWith({ actorId: ACTOR, status: null, limit: 200 });
    expect(page).toContain("<strong>입금 확인 요청이 들어왔어요</strong>");
    expect(page).toContain("받는 분 박서윤");
    expect(page).toContain("2026-12-09 10:14 KST · 알림 번호 1042");
    expect(summaries(page)).toEqual(["알림 취소", "다시 보내기"]);
    expect(page).toContain('name="id" value="a2"');
    expect(page).toContain("한 알림은 3번까지 되돌릴 수 있습니다.");
    expect(chipsOf(page)).toEqual(["보낼 차례14", "실패1", "보냄0", "취소함2", "*전체17"]);
  });
  it("실거래 꺼짐: 발송 꺼짐 안내 + 불러오지 않음 안내, 칩 숫자 없음", async () => {
    m.listOutbox.mockResolvedValue(DISABLED);
    const page = await outbox();
    expect(page).toContain("알림은 아직 실제로 보내지 않습니다");
    expect(page).toContain("지금은 대기열을 불러오지 않습니다");
    expect(page).not.toContain("<small>");
    expect(page).toContain("보낼 차례 알림이 없습니다.");
  });

  // 12-12 전송 확인 대기(Resend R3 보류, Codex-master msg_e1a6e4cfac27)
  const HOLD_ID = "44444444-4444-4444-8444-444444444444";
  const holdRow = (over: Record<string, unknown> = {}) => ({
    id: HOLD_ID, kind: "member.payment_mismatch", audience: "member", order_id: "o9", campaign_id: CAMP, status: "failed", attempts: 2,
    last_error: "IDEMPOTENCY_EXPIRED", first_sent_at: "2026-12-10T01:00:00Z", hold_at: "2026-12-11T02:30:00Z", created_at: "2026-12-10T00:58:00Z", ...over,
  });
  const listWith = (items: unknown[]) => ok({ items, counts: { pending: 3, sent: 5, failed: 1, cancelled: 0 } });

  it("보류 없음: '전송 확인 필요' 칩·안내 없음(기존 칩 그대로)", async () => {
    m.listOutbox.mockResolvedValue(listWith([]));
    const page = await outbox();
    expect(m.listResendHolds).toHaveBeenCalledWith({ actorId: ACTOR });
    expect(page).not.toContain("전송 확인 필요");
    expect(chipsOf(page)).toEqual(["*보낼 차례3", "실패1", "보냄5", "취소함0", "전체9"]);
  });

  it("보류 있음 + 실패 보기: 위 안내·칩 숫자, 보류 행은 일반 다시 보내기·취소 대신 확인 목록 링크(보류 아닌 실패는 그대로)", async () => {
    m.listResendHolds.mockResolvedValue(ok({ items: [holdRow()] }));
    m.listOutbox.mockResolvedValue(listWith([
      { id: HOLD_ID, seq: 2001, kind: "member.payment_mismatch", audience: "member", recipient_name: "박서윤", order_id: "o9", campaign_id: CAMP, status: "failed", created_at: "2026-12-10T00:58:00Z", cancel_reason: null, resend_hold_at: "2026-12-11T02:30:00Z" },
      { id: "a7", seq: 2002, kind: "admin.payment_reported", audience: "admins", recipient_name: null, order_id: "o8", campaign_id: CAMP, status: "failed", created_at: "2026-12-10T01:58:00Z", cancel_reason: null, resend_hold_at: null },
    ]));
    const page = await outbox("failed");
    expect(m.listOutbox).toHaveBeenCalledWith({ actorId: ACTOR, status: "failed", limit: 200 });
    expect(page).toContain("전송 확인이 필요한 알림 1건");
    expect(page).toContain('href="/admin/participation/outbox?status=hold">전송 확인 필요 알림 보기');
    expect(chipsOf(page)).toEqual(["보낼 차례3", "*실패1", "전송 확인 필요1", "보냄5", "취소함0", "전체9"]);
    expect(summaries(page)).toEqual(["다시 보내기"]); // 보류 아닌 a7만
    expect(page).toContain(`href="/admin/participation/outbox?status=hold#hold-${HOLD_ID}">전송 확인 필요 목록에서 처리`);
    expect(page).toContain('name="id" value="a7"');
    expect(page).not.toContain(`name="id" value="${HOLD_ID}"`);
  });

  it("'전송 확인 필요' 보기: 원인·처음 보낸 시각·멈춘 시각·보낸 횟수, 두 갈래 양식(결정 값·확인 표시 필수)", async () => {
    m.listResendHolds.mockResolvedValue(ok({ items: [holdRow(), holdRow({ id: "55555555-5555-4555-8555-555555555555", kind: "admin.payment_reported", audience: "admins", last_error: "SOMETHING_ELSE", first_sent_at: null, attempts: null, campaign_id: null })] }));
    m.listOutbox.mockResolvedValue(listWith([]));
    const page = await outbox("hold");
    expect(m.listOutbox).toHaveBeenCalledWith({ actorId: ACTOR, status: "failed", limit: 1 }); // 칩 숫자용
    expect(chipsOf(page)).toEqual(["보낼 차례3", "실패1", "*전송 확인 필요2", "보냄5", "취소함0", "전체9"]);
    expect(page).not.toContain("전송 확인이 필요한 알림 2건"); // 이 보기에서는 위 안내 대신 목록
    expect(page).toContain(`id="hold-${HOLD_ID}"`);
    expect(page).toContain("보류 원인: 처음 보낸 지 23시간이 지나도록 발송 결과를 확인하지 못했습니다.");
    expect(page).toContain("처음 보낸 시각 2026-12-10 10:00 KST · 멈춘 시각 2026-12-11 11:30 KST · 보낸 횟수 2번");
    expect(page).toContain("보류 원인: 발송 결과를 확인하지 못해 멈췄습니다(오류 코드 SOMETHING_ELSE).");
    expect(page).toContain("처음 보낸 시각 기록 없음 · 멈춘 시각 2026-12-11 11:30 KST</p>");
    expect(summaries(page)).toEqual(["받은 것 확인 → 알림 닫기", "받지 못함 확인 → 다시 보낼 차례", "받은 것 확인 → 알림 닫기", "받지 못함 확인 → 다시 보낼 차례"]);
    expect(page).toContain('name="decision" value="delivered"');
    expect(page).toContain('name="decision" value="resend"');
    expect(page).toContain('<input type="checkbox" required="" name="ack" value="NOT_DELIVERED_CHECKED"/>');
    expect((page.match(/name="ack"/g) ?? []).length).toBe(2); // resend 양식에만
    expect(page).not.toContain("보낼 차례로 되돌리기"); // 일반 다시 보내기 없음
    expect((page.match(/<label class="ds-pp-check ds-pp-check--wrap">/g) ?? []).length).toBe(2); // 좁은 칸에서 글을 체크 칸 아래로(320×200% 낱말 끊김 막기, 12-12 실측)
    const css = readFileSync("src/styles/design.css", "utf8");
    expect(css).toContain(".ds-pp-form label.ds-pp-check--wrap { flex-wrap: wrap; }");
    expect(css).toContain(".ds-pp-form .ds-pp-check--wrap span { flex: 1 1 8em; min-width: 0; }");
  });

  it("보류 목록 읽기 실패: 오류 안내, 보류 보기는 보여 줄 수 없음 문장, 칩 숫자 없음", async () => {
    m.listResendHolds.mockResolvedValue({ ok: false, code: "FORBIDDEN", status: 403, message: "승인된 관리자만 처리할 수 있습니다.", order: null, detail: null });
    m.listOutbox.mockResolvedValue(listWith([]));
    const page = await outbox("hold");
    expect(page).toContain("전송 확인이 필요한 알림을 불러오지 못했습니다");
    expect(page).toContain("승인된 관리자만 처리할 수 있습니다. 발송 결과를 확인하지 못해 멈춘 알림은 일반 다시 보내기로는 나가지 않습니다.");
    expect(page).toContain("전송 확인이 필요한 알림을 보여 드릴 수 없습니다.");
    expect(page).toMatch(/aria-current="page" href="\/admin\/participation\/outbox\?status=hold">전송 확인 필요<\/a>/);
  });

  it("실거래 꺼짐이면 보류도 꺼짐 안내만(따로 오류 안내 없음)", async () => {
    m.listOutbox.mockResolvedValue(DISABLED);
    m.listResendHolds.mockResolvedValue(DISABLED);
    const page = await outbox();
    expect(page).toContain("지금은 대기열을 불러오지 않습니다");
    expect(page).not.toContain("전송 확인");
  });

  // 12-12 보완(Codex-master msg_12900edc6ca9, Codex-test msg_e00dc87850b1 재현): 보류 판정은 일반 목록의 서버 표식
  const row = (id: string, status: string, extra: Record<string, unknown>) => ({
    id, seq: 3000, kind: "admin.payment_reported", audience: "admins", recipient_name: null, order_id: "o1", campaign_id: CAMP, status, created_at: "2026-12-10T01:00:00Z", cancel_reason: null, ...extra,
  });
  const HOLD_FAIL = { ok: false, code: "INTERNAL", status: 500, message: "잠시 뒤 다시 시도해 주세요.", order: null, detail: null };

  it("결함 재현: 보류 목록 읽기 실패여도 서버 표식이 보류면 일반 다시 보내기·취소 없음, 칩 숫자는 counts.resend_hold", async () => {
    m.listResendHolds.mockResolvedValue(HOLD_FAIL);
    m.listOutbox.mockResolvedValue(ok({
      items: [row("h-fail", "failed", { resend_hold_at: "2026-12-11T02:30:00Z" }), row("h-pend", "pending", { resend_hold_at: "2026-12-11T03:30:00Z" }), row("c1", "failed", { resend_hold_at: null })],
      counts: { pending: 1, sent: 0, failed: 2, cancelled: 0, resend_hold: 2 },
    }));
    const page = await outbox("all");
    expect(page).toContain("전송 확인이 필요한 알림을 불러오지 못했습니다");
    expect(summaries(page)).toEqual(["다시 보내기"]); // 보류 아닌 c1만
    expect(page).toContain('name="id" value="c1"');
    expect(page).not.toContain('name="id" value="h-fail"');
    expect(page).not.toContain('name="id" value="h-pend"');
    expect((page.match(/전송 확인 필요 목록에서 처리/g) ?? []).length).toBe(2);
    expect(chipsOf(page)).toEqual(["보낼 차례1", "실패2", "전송 확인 필요2", "보냄0", "취소함0", "*전체3"]);
  });

  it("보류 목록에 없는(페이지 밖·늦게 멈춘) 알림도 서버 표식이 보류면 보류, 위 안내 숫자는 counts.resend_hold", async () => {
    m.listOutbox.mockResolvedValue(ok({ items: [row("late", "failed", { resend_hold_at: "2026-12-12T01:00:00Z" })], counts: { pending: 0, sent: 0, failed: 1, cancelled: 0, resend_hold: 7 } }));
    const page = await outbox("failed");
    expect(summaries(page)).toEqual([]);
    expect(page).toContain("전송 확인이 필요한 알림 7건");
    expect(chipsOf(page)).toContain("전송 확인 필요7");
  });

  it("표식을 알 수 없는 응답(칸 없음): 실패·보낼 차례는 일반 다시 보내기·취소를 감추고 안내, 보냄·취소함은 그대로", async () => {
    m.listOutbox.mockResolvedValue(ok({ items: [row("u1", "failed", {}), row("u2", "pending", {}), row("u3", "sent", {})], counts: { pending: 1, sent: 1, failed: 1, cancelled: 0 } }));
    const page = await outbox("all");
    expect(summaries(page)).toEqual([]);
    expect((page.match(/전송 확인이 필요한 알림인지 확인하지 못해 다시 보내기·취소를 잠시 감췄습니다/g) ?? []).length).toBe(2);
    expect(page).not.toContain("전송 확인이 필요한 알림 "); // 위 안내·칩은 없음(보류 근거 없음)
    expect(chipsOf(page)).toEqual(["보낼 차례1", "실패1", "보냄1", "취소함0", "*전체3"]);
  });

  it("parseOutbox 보류 표식: 칸 있음·null·없음·이상한 값과 counts.resend_hold", async () => {
    const { parseOutbox } = await import("@/app/admin/participation/_view/labels");
    const r = parseOutbox({
      items: [row("a", "failed", { resend_hold_at: "2026-12-11T02:30:00Z", resend_hold_first_sent_at: "2026-12-10T01:00:00Z" }), row("b", "failed", { resend_hold_at: null }), row("c", "failed", {}), row("d", "failed", { resend_hold_at: 5 })],
      counts: { resend_hold: 3 },
    });
    expect(r.items.map((x) => x.hold)).toEqual(["held", "clear", "unknown", "unknown"]);
    expect(r.items[0]?.holdFirstSentAt).toBe("2026-12-10T01:00:00Z");
    expect(r.holdCount).toBe(3);
    expect(parseOutbox({ items: [], counts: {} }).holdCount).toBeNull();
  });
});

describe("서버 동작", () => {
  const actions = () => import("@/app/admin/participation/actions");
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  const prev = { seq: 4, tone: null, message: null };
  const ORDER = "33333333-3333-4333-8333-333333333333";
  const done = { ok: true, replay: false, message: "", order: null, detail: null };

  it("승인 관리자가 아니면 Backend 함수를 부르지 않는다", async () => {
    m.viewer = { kind: "member", userId: "x", approval: "approved", roles: ["member"] };
    const a = await actions();
    for (const run of [a.verifyPaymentAction, a.reopenRefundAction, a.recordLatePaymentAction, a.retryOutboxItemAction, a.resolveResendHoldAction]) {
      expect(await run(prev, fd({ orderId: ORDER, expectedVersion: "3", receivedKrw: "44000", id: "a1", reason: "r" }))).toEqual({ seq: 5, tone: "error", message: "승인된 관리자만 처리할 수 있습니다." });
    }
    for (const f of [m.verifyPayment, m.reopenRefund, m.recordLatePayment, m.retryOutboxItem, m.resolveResendHold]) expect(f).not.toHaveBeenCalled();
  });

  it("오래 열린 페이지에서 보류 알림 다시 보내기·취소: 서버 거절 문장을 그대로 보이고 이동하지 않음", async () => {
    const a = await actions();
    const held = { ok: false, code: "INVALID_TRANSITION", status: 409, message: "전송 확인이 필요한 알림입니다. 전송 확인 필요 목록에서 처리해 주세요.", order: null, detail: null };
    m.retryOutboxItem.mockResolvedValue(held);
    expect(await a.retryOutboxItemAction(prev, fd({ id: "h1", reason: "다시" }))).toEqual({ seq: 5, tone: "error", message: held.message });
    m.cancelOutboxItem.mockResolvedValue(held);
    expect(await a.cancelOutboxItemAction(prev, fd({ id: "h1", reason: "취소" }))).toEqual({ seq: 5, tone: "error", message: held.message });
  });

  it("전송 확인 처리: 세션 actorId·결정·사유·확인 표시를 그대로 넘기고 성공하면 보류 보기로, 실패는 서버 문장", async () => {
    const a = await actions();
    m.resolveResendHold.mockResolvedValue(done);
    await expect(a.resolveResendHoldAction(prev, fd({ id: "h1", decision: "resend", reason: "전화로 확인", ack: "NOT_DELIVERED_CHECKED" }))).rejects.toMatchObject({ to: "/admin/participation/outbox?status=hold&notice=done" });
    expect(m.resolveResendHold).toHaveBeenCalledWith({ actorId: ACTOR, id: "h1", decision: "resend", reason: "전화로 확인", ack: "NOT_DELIVERED_CHECKED" });
    await expect(a.resolveResendHoldAction(prev, fd({ id: "h1", decision: "delivered", reason: "받았다고 함" }))).rejects.toMatchObject({ to: "/admin/participation/outbox?status=hold&notice=done" });
    expect(m.resolveResendHold).toHaveBeenLastCalledWith({ actorId: ACTOR, id: "h1", decision: "delivered", reason: "받았다고 함", ack: null });
    m.resolveResendHold.mockResolvedValue({ ok: false, code: "INVALID_TRANSITION", status: 409, message: "확인을 기다리는 알림이 아닙니다.", order: null, detail: null });
    expect(await a.resolveResendHoldAction(prev, fd({ id: "h1", decision: "delivered", reason: "또" }))).toEqual({ seq: 5, tone: "error", message: "확인을 기다리는 알림이 아닙니다." });
    m.resolveResendHold.mockResolvedValue(DISABLED);
    expect((await a.resolveResendHoldAction(prev, fd({ id: "h1", decision: "delivered", reason: "또" }))).tone).toBe("warning");
    expect(m.revalidatePath).toHaveBeenCalledWith("/admin/participation/outbox");
  });

  it("입금 확인: 금액 쉼표·원 제거, actorId는 세션, 실거래 꺼짐은 쉬운 말 경고", async () => {
    m.verifyPayment.mockResolvedValue(DISABLED);
    const out = await (await actions()).verifyPaymentAction(prev, fd({ campaignId: CAMP, orderId: ORDER, expectedVersion: "3", receivedKrw: "44,000원", reconciliationRef: "IBK-1", actorId: "99999999-9999-4999-8999-999999999999" }));
    expect(m.verifyPayment).toHaveBeenCalledWith({ actorId: ACTOR, orderId: ORDER, expectedVersion: 3, receivedKrw: 44000, reconciliationRef: "IBK-1" });
    expect(out).toEqual({ seq: 5, tone: "warning", message: "지금은 처리할 수 없습니다. 실거래가 꺼져 있어 기록은 바뀌지 않았습니다." });
  });

  it("숫자가 아닌 금액·버전은 NaN으로 넘겨 서버가 거절(꾸며 고치지 않음)", async () => {
    m.verifyPayment.mockResolvedValue({ ok: false, code: "INVALID_AMOUNT", status: 400, message: "받은 금액은 1원 이상 1억 원 이하의 정수여야 합니다. 들어온 돈이 없으면 입금 내역 없음으로 처리해 주세요.", order: null, detail: null });
    const out = await (await actions()).verifyPaymentAction(prev, fd({ orderId: ORDER, expectedVersion: "x", receivedKrw: "4만" }));
    const arg = m.verifyPayment.mock.calls[0]![0];
    expect(Number.isNaN(arg.receivedKrw) && Number.isNaN(arg.expectedVersion)).toBe(true);
    expect(out.tone).toBe("error");
    expect(out.message).toContain("들어온 돈이 없으면 입금 내역 없음으로");
  });

  it("성공하면 그 캠페인 화면과 첫 화면을 다시 그리고, 보던 칩을 지켜 ?notice=done으로", async () => {
    m.cancelOrder.mockResolvedValue(done);
    await expect((await actions()).cancelOrderAction(prev, fd({ campaignId: CAMP, view: "problem", orderId: ORDER, expectedVersion: "3", reason: "요청" })))
      .rejects.toMatchObject({ to: `/admin/participation/campaigns/${CAMP}?view=problem&notice=done` });
    expect(m.revalidatePath).toHaveBeenCalledWith(`/admin/participation/campaigns/${CAMP}`);
    expect(m.revalidatePath).toHaveBeenCalledWith("/admin/participation");
    m.cancelOrder.mockResolvedValue(done);
    await expect((await actions()).cancelOrderAction(prev, fd({ campaignId: CAMP, view: "../x", orderId: ORDER, expectedVersion: "3", reason: "요청" })))
      .rejects.toMatchObject({ to: `/admin/participation/campaigns/${CAMP}?notice=done` });
  });

  it("반려 취소·늦게 온 돈: 세션 actorId와 양식 값만 넘김", async () => {
    const a = await actions();
    m.reopenRefund.mockResolvedValue({ ok: false, code: "CONFLICT", status: 409, message: "돌려줄 돈이 남아 있지 않습니다.", order: null, detail: null });
    expect((await a.reopenRefundAction(prev, fd({ campaignId: CAMP, orderId: ORDER, expectedVersion: "7", reason: "다시" }))).message).toBe("돌려줄 돈이 남아 있지 않습니다.");
    expect(m.reopenRefund).toHaveBeenCalledWith({ actorId: ACTOR, orderId: ORDER, expectedVersion: 7, reason: "다시" });
    m.recordLatePayment.mockResolvedValue(DISABLED);
    expect((await a.recordLatePaymentAction(prev, fd({ campaignId: CAMP, orderId: ORDER, expectedVersion: "7", receivedKrw: "12 000", reason: "늦음", reconciliationRef: "R-9" }))).tone).toBe("warning");
    expect(m.recordLatePayment).toHaveBeenCalledWith({ actorId: ACTOR, orderId: ORDER, expectedVersion: 7, receivedKrw: 12000, reason: "늦음", reconciliationRef: "R-9" });
  });

  it("환불 단계는 start·complete·reject만, 알림 취소·다시 보내기는 대기열로 돌아감", async () => {
    const a = await actions();
    expect((await a.refundStepAction(prev, fd({ step: "drop" }))).message).toBe("환불 단계가 올바르지 않습니다.");
    expect(m.refundStep).not.toHaveBeenCalled();
    m.cancelOutboxItem.mockResolvedValue(done);
    await expect(a.cancelOutboxItemAction(prev, fd({ id: "a1", reason: "중복" }))).rejects.toMatchObject({ to: "/admin/participation/outbox?notice=done" });
    expect(m.cancelOutboxItem).toHaveBeenCalledWith({ actorId: ACTOR, id: "a1", reason: "중복" });
    m.retryOutboxItem.mockResolvedValue(done);
    await expect(a.retryOutboxItemAction(prev, fd({ id: "a2", reason: "주소 고침" }))).rejects.toMatchObject({ to: "/admin/participation/outbox?status=failed&notice=done" });
    expect(m.retryOutboxItem).toHaveBeenCalledWith({ actorId: ACTOR, id: "a2", reason: "주소 고침" });
    m.retryOutboxItem.mockResolvedValue({ ok: false, code: "CONFLICT", status: 409, message: "다시 보내기는 3번까지입니다.", order: null, detail: { retry_count: 3, retry_max: 3 } });
    expect((await a.retryOutboxItemAction(prev, fd({ id: "a2", reason: "또" }))).message).toBe("다시 보내기는 3번까지입니다.");
  });

  it("미달 전액 환불: 캠페인 번호와 사유만 넘김", async () => {
    m.closeShortfall.mockResolvedValue({ ok: false, code: "CONFLICT", status: 409, message: "확인 요청 3건을 먼저 처리해 주세요.", order: null, detail: { reported: 3 } });
    const out = await (await actions()).closeShortfallAction(prev, fd({ campaignId: CAMP, reason: "미달" }));
    expect(m.closeShortfall).toHaveBeenCalledWith({ actorId: ACTOR, campaignId: CAMP, reason: "미달" });
    expect(out).toEqual({ seq: 5, tone: "error", message: "확인 요청 3건을 먼저 처리해 주세요." });
  });
});
