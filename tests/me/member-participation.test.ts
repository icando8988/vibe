/**
 * 회원 내 참여·입금 안내 화면(FRONT-MEMBER-PARTICIPATION, 2026-12-09). 상태 대응표, 두 화면 렌더, 서버 동작 배선을 확인한다.
 * Backend 회원 함수(service.ts)와 getViewer는 가짜. 계좌 값은 모두 가짜(000-1111-2222 등).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  viewer: {} as Record<string, unknown>,
  listMyParticipations: vi.fn(),
  reportPayment: vi.fn(),
  cancelParticipation: vi.fn(),
  submitRefundAccount: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", async (orig) => ({ ...(await orig<object>()), getViewer: async () => m.viewer }));
vi.mock("@/server/participations/service", () => ({
  listMyParticipations: m.listMyParticipations,
  reportPayment: m.reportPayment,
  cancelParticipation: m.cancelParticipation,
  submitRefundAccount: m.submitRefundAccount,
}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  usePathname: () => "/me",
}));

const USER = "11111111-1111-4111-8111-111111111111";
const ORDER = "33333333-3333-4333-8333-333333333333";
const MEMBER = { kind: "member", userId: USER, approval: "approved", roles: ["member"] };
const DISABLED = { ok: false, code: "TRANSACTIONS_DISABLED", status: 503, message: "지금은 신청을 받지 않습니다.", order: null, detail: null };
let n = 0;
const row = (over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, campaign_id: "c", book_title: "작심천일 여정 기록집", book_format: "print",
  quantity: 2, unit_price_krw: 18000, shipping_fee_krw: 3000, discount_krw: 0, total_krw: 39000,
  order_status: "active", payment_status: "unpaid", refund_status: "none", fulfillment_status: "not_ready", display_status: "active",
  expires_at: "2026-12-12T06:20:00Z", payment_deadline_at: null, campaign_closes_at: "2026-12-20T09:00:00Z", recruitment_status: "open",
  version: 4, created_at: "2026-12-09T06:20:00Z", received_krw: 0, last_report: null, refund: null, payment_account: null,
  can_cancel: true, refund_account: null, can_report_payment: true, ...over,
});
const ok = (items: unknown[]) => ({ ok: true, message: "", items });
const html = (s: string) => s.replace(/<!-- -->/g, "");
const summaries = (s: string) => [...s.matchAll(/<summary>([^<]+)<\/summary>/g)].map((x) => x[1]);
const badges = (s: string) => [...s.matchAll(/class="ds-mp-badge[^"]*">([^<]+)</g)].map((x) => x[1]);

beforeEach(() => {
  m.viewer = { ...MEMBER };
  for (const f of Object.values(m)) if (typeof f === "function" && "mockReset" in f) f.mockReset();
});

describe("상태 대응표(labels)", async () => {
  const { parseMemberOrder, rowView, kstDateTime, orderMeta } = await import("@/app/me/_participation/labels");
  const view = (over: Record<string, unknown>) => rowView(parseMemberOrder(row(over))!);

  it("한국 시간 날짜: 12월 12일(토) 오후 3:20, 자정·정오", () => {
    expect(kstDateTime("2026-12-12T06:20:00Z")).toBe("12월 12일(토) 오후 3:20");
    expect(kstDateTime("2026-12-11T15:05:00Z")).toBe("12월 12일(토) 오전 12:05");
    expect(kstDateTime("2026-12-12T03:00:00Z")).toBe("12월 12일(토) 오후 12:00");
    expect(kstDateTime("x")).toBeNull();
    expect(orderMeta(parseMemberOrder(row())!)).toBe("2권 · 39,000원 · 12월 9일 신청");
  });

  it.each([
    ["입금 기다림", {}, ["입금 기다림"], "primary", true, "direct", null],
    ["입금 확인 안 됨", { last_report: { status: "rejected", member_message: "보낸 이름이 달라요", created_at: "x" } }, ["입금 확인 안 됨"], "secondary", true, "direct", null],
    ["입금 확인 중", { payment_status: "reported", can_report_payment: false }, ["입금 확인 중"], null, false, "request", null],
    ["금액 확인 중", { payment_status: "mismatch", received_krw: 30000, can_report_payment: false }, ["금액 확인 중"], null, false, "request", null],
    ["입금 확인됨 책 준비 중", { payment_status: "verified", can_report_payment: false }, ["입금 확인됨", "책 준비 중"], null, false, "request", null],
    ["보냄은 서버가 취소 막음", { payment_status: "verified", fulfillment_status: "shipped", can_cancel: false, can_report_payment: false }, ["입금 확인됨", "보냄"], null, false, null, null],
    ["받음", { order_status: "completed", payment_status: "verified", can_cancel: false, can_report_payment: false }, ["받음"], null, false, null, null],
    ["취소 요청됨(단추 없음)", { order_status: "cancellation_requested", payment_status: "verified", can_cancel: false, can_report_payment: false }, ["취소 요청됨"], null, false, null, null],
    ["취소됨 돈 없음", { order_status: "cancelled", can_cancel: false, can_report_payment: false }, ["취소됨"], null, false, null, null],
    ["환불 접수 계좌 없음", { order_status: "cancelled", payment_status: "verified", refund_status: "requested", refund: { amount_krw: 39000, status: "requested" }, refund_account: { submitted: false, submitted_at: null, can_submit: true }, can_cancel: false, can_report_payment: false }, ["취소됨", "환불 접수", "계좌를 적어 주세요"], null, false, null, "first"],
    ["환불 접수 계좌 있음", { order_status: "cancelled", refund_status: "requested", refund: { amount_krw: 39000, status: "requested" }, refund_account: { submitted: true, submitted_at: "2026-12-08T05:02:00Z", can_submit: true }, can_cancel: false, can_report_payment: false }, ["취소됨", "환불 접수"], null, false, null, "edit"],
    ["환불 진행 중 계좌 있음", { order_status: "cancelled", refund_status: "processing", refund: { amount_krw: 21000, status: "processing" }, refund_account: { submitted: true, submitted_at: "2026-12-08T05:02:00Z", can_submit: false }, can_cancel: false, can_report_payment: false }, ["취소됨", "환불 진행 중"], null, false, null, "locked"],
    ["환불 진행 중 계좌 처음", { order_status: "cancelled", refund_status: "processing", refund: { amount_krw: 21000, status: "processing" }, refund_account: { submitted: false, submitted_at: null, can_submit: true }, can_cancel: false, can_report_payment: false }, ["취소됨", "환불 진행 중", "계좌를 적어 주세요"], null, false, null, "first"],
    ["환불 끝", { order_status: "cancelled", refund_status: "completed", refund: { amount_krw: 21000, status: "completed" }, can_cancel: false, can_report_payment: false }, ["취소됨", "환불 끝"], null, false, null, null],
    ["환불 반려", { order_status: "cancelled", refund_status: "rejected", refund: { amount_krw: 21000, status: "rejected" }, can_cancel: false, can_report_payment: false }, ["취소됨", "환불 반려"], null, false, null, null],
    ["모집 미달", { order_status: "cancelled", recruitment_status: "cancelled", refund_status: "requested", refund: { amount_krw: 26000, status: "requested" }, refund_account: { submitted: false, submitted_at: null, can_submit: true }, can_cancel: false, can_report_payment: false }, ["모집 미달로 취소", "환불 접수", "계좌를 적어 주세요"], null, false, null, "first"],
  ])("%s", (_name, over, names, guide, report, cancel, account) => {
    const v = view(over);
    expect(v.badges.map((b) => b.text)).toEqual(names);
    expect([v.guide, v.report, v.cancel, v.account]).toEqual([guide, report, cancel, account]);
  });

  it("기한 지난 입금 전(display_status expired): 서버 칸이 참이어도 취소·입금 알림 숨김, 모집 중이면 다시 신청", () => {
    const v = view({ display_status: "expired", can_cancel: true, can_report_payment: true });
    expect([v.badges[0]!.text, v.cancel, v.report, v.guide, v.reapply]).toEqual(["기한 지나 풀림", null, false, null, true]);
    expect(view({ order_status: "expired", display_status: "expired", recruitment_status: "closed" }).reapply).toBe(false);
  });

  it("반려 문장은 회원용 member_message만, 금액 다름은 서버 금액 그대로", () => {
    const flat = (v: ReturnType<typeof view>) => v.lines.map((l) => l.map((p) => (typeof p === "string" ? p : p.deadline)).join("")).join(" / ");
    expect(flat(view({ last_report: { status: "rejected", member_message: "보낸 이름이 달라요" } }))).toBe(
      "알려 주신 입금을 통장에서 찾지 못했습니다. / 운영자 안내: 보낸 이름이 달라요 / 보낸 이름과 금액을 확인한 뒤 다시 알려 주세요. 12월 12일(토) 오후 3:20까지 다시 알려 주지 않으면 신청이 풀립니다.",
    );
    expect(flat(view({ payment_status: "mismatch", received_krw: 30000 }))).toContain("보내신 돈 30,000원이 신청 금액 39,000원과 달라");
  });

  it("id·version·상태가 이상한 줄은 버림", () => {
    expect(parseMemberOrder({ id: 1 })).toBeNull();
    expect(parseMemberOrder(row({ version: "4" }))).toBeNull();
  });
});

describe("내 참여 /me", () => {
  async function me(sp: Record<string, string> = {}) {
    const { default: Page } = await import("@/app/me/page");
    return html(renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) })));
  }
  const PAYMENT_ACCOUNT = { bank_name: "가짜은행", account_number: "000-1111-2222", holder_name: "가짜예금주" };

  it("세션 회원 번호로만 부르고, 줄마다 서버 칸대로 단추", async () => {
    m.listMyParticipations.mockResolvedValue(ok([
      row({ payment_account: PAYMENT_ACCOUNT }),
      row({ payment_status: "verified", fulfillment_status: "shipped", can_cancel: false, can_report_payment: false }),
      row({ order_status: "cancelled", recruitment_status: "cancelled", book_title: "길 위의 사진첩", refund_status: "requested", refund: { amount_krw: 26000, status: "requested" }, refund_account: { submitted: false, submitted_at: null, can_submit: true }, can_cancel: false, can_report_payment: false }),
      row({ order_status: "cancelled", refund_status: "processing", refund: { amount_krw: 21000, status: "processing" }, refund_account: { submitted: true, submitted_at: "2026-12-08T05:02:00Z", can_submit: false }, can_cancel: false, can_report_payment: false }),
    ]));
    const page = await me({ notice: "done" });
    expect(m.listMyParticipations).toHaveBeenCalledWith({ userId: USER });
    expect(page).toContain('<main id="main-content" tabindex="-1" class="ds-main ds-main--keep-all">');
    expect(page).toContain('<div class="ds-mp-page">');
    expect(page).toContain("처리했습니다");
    expect(page).toContain("&quot;길 위의 사진첩&quot; 모집이 목표에 못 미쳐 취소되었습니다.");
    expect(summaries(page)).toEqual(["입금했다고 알리기", "신청 취소"]);
    expect(page).toContain(`href="/me/participations/`);
    expect(page).toContain("환불 받을 계좌");
    const acct = page.match(/<input[^>]*name="accountNumber"[^>]*>/)?.[0] ?? "";
    for (const a of [/inputmode="numeric"/i, /maxlength="40"/i, /autocomplete="off"/i, /required=""/]) expect(acct).toMatch(a);
    expect(page).toContain("(숫자만 적어 주세요)");
    expect(page).toContain("적어 주신 계좌로 보냅니다(12월 8일(화) 오후 2:02에 저장). 송금을 시작해 계좌를 바꿀 수 없습니다. 바꿔야 하면 문의해 주세요.");
    // 목록에는 받는 계좌(입금 안내 화면 몫)도, 환불 계좌 값도 나오지 않음
    expect(page).not.toContain("000-1111-2222");
    expect(page).toContain('name="expectedVersion" value="4"');
    expect(page).toContain('name="back" value="list"');
    expect(page).not.toMatch(/name="(userId|user_id|actorId)"/);
    expect(badges(page)).toEqual(["입금 기다림", "입금 확인됨", "보냄", "모집 미달로 취소", "환불 접수", "계좌를 적어 주세요", "취소됨", "환불 진행 중"]);
    expect(page).toContain('href="/me/profile"');
  });

  it("빈 목록, 실거래 꺼짐, 다른 실패", async () => {
    m.listMyParticipations.mockResolvedValue(ok([]));
    expect(await me()).toContain('아직 신청한 책이 없습니다. <a class="ds-text-link" href="/books">책과 참여 보기</a>');
    m.listMyParticipations.mockResolvedValue(DISABLED);
    const off = await me();
    expect(off).toContain("지금은 참여 신청을 받지 않습니다");
    expect(off).not.toContain("불러오지 못했습니다");
    m.listMyParticipations.mockResolvedValue({ ok: false, code: "NOT_CONFIGURED", status: 503, message: "지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요." });
    expect(await me()).toContain("신청 내역을 불러오지 못했습니다");
  });

  it("승인 대기·로그인 전은 예전 안내 그대로, 목록을 부르지 않음", async () => {
    m.viewer = { kind: "member", userId: USER, approval: "pending", roles: ["member"] };
    expect(await me()).toContain("회원 승인 대기 중입니다");
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    expect(await me()).toContain("로그인이 필요합니다");
    expect(m.listMyParticipations).not.toHaveBeenCalled();
  });
});

describe("입금 안내 /me/participations/[orderId]", () => {
  async function guide(id = ORDER, sp: Record<string, string> = {}) {
    const { default: Page } = await import("@/app/me/participations/[orderId]/page");
    return html(renderToStaticMarkup(await Page({ params: Promise.resolve({ orderId: id }), searchParams: Promise.resolve(sp) })));
  }

  it("입금할 차례: 보낼 돈·받는 계좌·기한·입금 알림 양식(돌아갈 곳 guide)", async () => {
    m.listMyParticipations.mockResolvedValue(ok([row({ id: ORDER, payment_account: { bank_name: "가짜은행", account_number: "000-1111-2222", holder_name: "가짜예금주" } })]));
    const page = await guide(ORDER, { notice: "applied" });
    expect(m.listMyParticipations).toHaveBeenCalledWith({ userId: USER, orderId: ORDER });
    expect(page).toContain('<nav aria-label="현재 위치" class="ds-breadcrumb">');
    expect(page).toContain("신청을 받았습니다");
    expect(page).toContain("작심천일 여정 기록집 2권을 잡아 두었습니다.");
    expect(page).toContain('<p class="ds-mp-pay-amount">39,000원</p>');
    expect(page).toContain("가짜은행 000-1111-2222<small>예금주 가짜예금주</small>");
    expect(page).toContain("12월 12일(토) 오후 3:20까지");
    expect(page).toContain('name="back" value="guide"');
    expect(page).toContain("(보내는 분 이름(예: 홍길동), 계좌번호는 적지 마세요. 200자까지)");
    expect(page).toContain("입금 알림 메모에 통장에 찍힐 보내는 분 이름을 적어 주세요.");
    expect(page).not.toContain("가입하신 이름과 같게");
  });

  it("받는 계좌가 없으면 자리 안내, 반려됐으면 회원용 문장", async () => {
    m.listMyParticipations.mockResolvedValue(ok([row({ id: ORDER, last_report: { status: "rejected", member_message: "금액이 달라요" } })]));
    const page = await guide();
    expect(page).toContain("받는 계좌가 아직 정해지지 않았습니다.");
    expect(page).toContain("운영자 안내: 금액이 달라요 보낸 이름과 금액을 확인한 뒤 다시 알려 주세요.");
  });

  it("입금할 차례가 아니면 상태 한 줄, 기한 지난 입금 전도 마찬가지", async () => {
    m.listMyParticipations.mockResolvedValue(ok([row({ id: ORDER, payment_status: "reported", can_report_payment: false })]));
    const page = await guide();
    expect(page).toContain("이 신청은 지금 입금할 차례가 아닙니다.");
    expect(summaries(page)).toEqual(["취소 요청"]);
    expect(page).not.toContain("입금 안내 보기");
    m.listMyParticipations.mockResolvedValue(ok([row({ id: ORDER, display_status: "expired" })]));
    expect(await guide()).toContain("기한 지나 풀림");
  });

  it("없는 신청·이상한 번호는 없는 화면, 로그인 전은 로그인 안내(돌아올 곳 포함)", async () => {
    m.listMyParticipations.mockResolvedValue(ok([]));
    await expect(guide()).rejects.toThrow("NOT_FOUND");
    await expect(guide("abc")).rejects.toThrow("NOT_FOUND");
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    const page = await guide();
    expect(page).toContain(`href="/login?returnTo=%2Fme%2Fparticipations%2F${ORDER}"`);
    m.listMyParticipations.mockResolvedValue(DISABLED);
    m.viewer = { ...MEMBER };
    expect(await guide()).toContain("지금은 참여 신청을 받지 않습니다");
  });
});

describe("서버 동작", () => {
  const actions = () => import("@/app/me/_participation/actions");
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  const prev = { seq: 2, tone: null, message: null };
  const done = { ok: true, replay: false, message: "", order: null };

  it("승인 회원이 아니면 서버 함수를 부르지 않음", async () => {
    m.viewer = { kind: "member", userId: USER, approval: "pending", roles: ["member"] };
    const a = await actions();
    for (const run of [a.reportPaymentAction, a.cancelParticipationAction, a.refundAccountAction]) {
      expect(await run(prev, fd({ orderId: ORDER, expectedVersion: "4" }))).toEqual({ seq: 3, tone: "error", message: "로그인한 승인 회원만 처리할 수 있습니다." });
    }
    expect(m.reportPayment).not.toHaveBeenCalled();
    expect(m.cancelParticipation).not.toHaveBeenCalled();
    expect(m.submitRefundAccount).not.toHaveBeenCalled();
  });

  it("입금 알림: 세션 회원 번호, 양식 user_id 무시, 성공하면 두 화면 다시 그리고 돌아갈 곳으로", async () => {
    m.reportPayment.mockResolvedValue(done);
    await expect((await actions()).reportPaymentAction(prev, fd({ orderId: ORDER, expectedVersion: "4", memberNote: "엄마 이름으로", back: "guide", userId: "99999999-9999-4999-8999-999999999999" })))
      .rejects.toMatchObject({ to: `/me/participations/${ORDER}?notice=done` });
    expect(m.reportPayment).toHaveBeenCalledWith({ userId: USER, orderId: ORDER, expectedVersion: 4, memberNote: "엄마 이름으로" });
    expect(m.revalidatePath).toHaveBeenCalledWith("/me");
    expect(m.revalidatePath).toHaveBeenCalledWith(`/me/participations/${ORDER}`);
  });

  it("취소: 돌아갈 곳이 list거나 이상하면 /me, 실거래 꺼짐은 쉬운 말 경고", async () => {
    const a = await actions();
    m.cancelParticipation.mockResolvedValue(done);
    await expect(a.cancelParticipationAction(prev, fd({ orderId: ORDER, expectedVersion: "4", reason: "", back: "list" }))).rejects.toMatchObject({ to: "/me?notice=done" });
    m.cancelParticipation.mockResolvedValue(done);
    await expect(a.cancelParticipationAction(prev, fd({ orderId: "../x", expectedVersion: "4", back: "guide" }))).rejects.toMatchObject({ to: "/me?notice=done" });
    m.cancelParticipation.mockResolvedValue(DISABLED);
    expect(await a.cancelParticipationAction(prev, fd({ orderId: ORDER, expectedVersion: "x" }))).toEqual({ seq: 3, tone: "warning", message: "지금은 처리할 수 없습니다. 실거래가 꺼져 있어 기록은 바뀌지 않았습니다." });
    expect(Number.isNaN(m.cancelParticipation.mock.calls[2]![0].expectedVersion)).toBe(true);
  });

  it("환불 계좌: 세 칸만 넘기고, 실패 안내에 계좌 원문을 담지 않음", async () => {
    m.submitRefundAccount.mockResolvedValue({ ok: false, code: "CONFLICT", status: 409, message: "환불 송금을 시작해 계좌를 바꿀 수 없습니다. 문의해 주세요." });
    const out = await (await actions()).refundAccountAction(prev, fd({ orderId: ORDER, bankName: "가짜은행", accountNumber: "000-1111-2222", holderName: "가짜예금주" }));
    expect(m.submitRefundAccount).toHaveBeenCalledWith({ userId: USER, orderId: ORDER, bankName: "가짜은행", accountNumber: "000-1111-2222", holderName: "가짜예금주" });
    expect(out).toEqual({ seq: 3, tone: "error", message: "환불 송금을 시작해 계좌를 바꿀 수 없습니다. 문의해 주세요." });
    expect(JSON.stringify(out)).not.toContain("1111");
  });
});
