/**
 * 책 한 권 화면과 참여 신청(FRONT-MEMBER-PARTICIPATION, 2026-12-09). 공개 읽기(getPublicBook·listPublicBooks)와 회원 신청 함수는 가짜.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  viewer: {} as Record<string, unknown>,
  getPublicBook: vi.fn(),
  listPublicBooks: vi.fn(),
  applyParticipation: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", async (orig) => ({ ...(await orig<object>()), getViewer: async () => m.viewer }));
vi.mock("@/server/books/public-service", () => ({ getPublicBook: m.getPublicBook, listPublicBooks: m.listPublicBooks }));
vi.mock("@/server/participations/service", () => ({ applyParticipation: m.applyParticipation, listMyParticipations: vi.fn(), reportPayment: vi.fn(), cancelParticipation: vi.fn(), submitRefundAccount: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  usePathname: () => "/books",
}));

const USER = "11111111-1111-4111-8111-111111111111";
const CAMP = "22222222-2222-4222-8222-222222222222";
const MEMBER = { kind: "member", userId: USER, approval: "approved", roles: ["member"] };
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const camp = (over: Record<string, unknown> = {}) => ({
  id: CAMP, channel: "direct", external_url: null, recruitment_status: "open",
  opens_at: iso(Date.now() - 3 * DAY), closes_at: iso(Date.now() + 20 * DAY), payment_deadline_at: null,
  unit_price_krw: 18000, shipping_fee_krw: 3000, min_goal_qty: 100, max_qty: 300, per_user_limit: null,
  verified_qty: 62, remaining_qty: 159, my_held_qty: 2, ...over,
});
const book = (over: Record<string, unknown> = {}, c: unknown[] = [camp()]) => ({ slug: "jakshim-1", title: "작심천일 여정 기록집", description: "1,000일 동안의 기록", format: "print", cover_url: null, campaigns: c, ...over });
const okBook = (b = book(), live = true) => ({ status: "ok", book: b, transactions_live: live });
const html = (s: string) => s.replace(/<!-- -->/g, "");

beforeEach(() => {
  m.viewer = { ...MEMBER };
  for (const f of Object.values(m)) if (typeof f === "function" && "mockReset" in f) f.mockReset();
});

describe("참여 칸 상태표(joinState)", async () => {
  const { joinState, pickCampaign, campaignFacts, goalOf, rules } = await import("@/app/books/_book/labels");
  const now = Date.now();
  const st = (b: ReturnType<typeof book>, ctx: Partial<{ live: boolean; viewer: "anonymous" | "not_approved" | "member" }> = {}) =>
    joinState(b as never, pickCampaign(b as never), { live: true, viewer: "member", now, ...ctx });

  it.each([
    ["캠페인 없음", book({}, []), {}, "none"],
    ["외부 판매", book({}, [camp({ channel: "external", external_url: "https://example.com/x" })]), {}, "external"],
    ["모집 미달 취소", book({}, [camp({ recruitment_status: "cancelled" })]), {}, "shortfall"],
    ["모집 전(상태)", book({}, [camp({ recruitment_status: "scheduled" })]), {}, "not_open"],
    ["모집 전(시각)", book({}, [camp({ opens_at: iso(now + DAY) })]), {}, "not_open"],
    ["모집 끝(상태)", book({}, [camp({ recruitment_status: "closed" })]), {}, "ended"],
    ["모집 끝(마감 지남)", book({}, [camp({ closes_at: iso(now - 1000) })]), {}, "ended"],
    ["실거래 꺼짐", book(), { live: false }, "off"],
    ["가격 없음", book({}, [camp({ unit_price_krw: null })]), {}, "no_price"],
    ["로그인 전", book(), { viewer: "anonymous" }, "login"],
    ["승인 전", book(), { viewer: "not_approved" }, "not_approved"],
    ["1인 최대", book({}, [camp({ my_held_qty: 5 })]), {}, "limit"],
    ["남은 수량 없음", book({}, [camp({ remaining_qty: 0 })]), {}, "sold_out"],
    ["신청 가능", book(), {}, "apply"],
  ] as [string, ReturnType<typeof book>, Partial<{ live: boolean; viewer: "anonymous" | "not_approved" | "member" }>, string][])("%s", (_n, b, ctx, kind) => {
    expect(st(b, ctx).kind).toBe(kind);
  });

  it("신청 가능 수량 = min(1인 최대 − 내 점유, 남은 수량), 전자책 배송비 0", () => {
    expect(st(book())).toMatchObject({ kind: "apply", maxQty: 3, held: 2, unit: 18000, shipping: 3000 });
    expect(st(book({}, [camp({ remaining_qty: 1, my_held_qty: 0 })]))).toMatchObject({ maxQty: 1 });
    expect(st(book({}, [camp({ per_user_limit: 10, remaining_qty: null, my_held_qty: null })]))).toMatchObject({ maxQty: 10, held: 0 });
    expect(st(book({ format: "ebook" }))).toMatchObject({ shipping: 0 });
  });

  it("외부 주소는 https만 링크", () => {
    expect(st(book({}, [camp({ channel: "external", external_url: "javascript:alert(1)" })]))).toEqual({ kind: "external", url: null });
    expect(st(book({}, [camp({ channel: "external", external_url: "http://example.com" })]))).toEqual({ kind: "external", url: null });
  });

  it("보여 줄 캠페인: 모집 중 → 모집 전 → 마지막", () => {
    const a = camp({ id: "a", recruitment_status: "closed" });
    const b2 = camp({ id: "b", recruitment_status: "scheduled" });
    const c = camp({ id: "c", recruitment_status: "open" });
    expect(pickCampaign(book({}, [a, b2, c]) as never)?.id).toBe("c");
    expect(pickCampaign(book({}, [a, b2]) as never)?.id).toBe("b");
    expect(pickCampaign(book({}, [a]) as never)?.id).toBe("a");
  });

  it("모집 정보·목표·규칙", () => {
    const b = book({}, [camp({ opens_at: "2026-12-01T00:00:00Z", closes_at: "2026-12-31T14:59:00Z" })]);
    expect(campaignFacts(b as never, b.campaigns[0] as never)).toEqual([
      ["모집 기간", "12월 1일(화) 오전 9:00 ~ 12월 31일(목) 오후 11:59"],
      ["입금 기한", "모집 마감과 같음(12월 31일(목) 오후 11:59)"],
      ["1인 최대", "5권"],
      ["배송비", "신청 한 번에 3,000원"],
    ]);
    expect(goalOf(camp() as never)).toEqual({ goal: 100, verified: 62, percent: 62 });
    expect(goalOf(camp({ min_goal_qty: null }) as never)).toBeNull();
    expect(goalOf(camp({ verified_qty: 150 }) as never)?.percent).toBe(100);
    expect(rules(book() as never)[0]).toBe("돈은 신청 뒤 이 화면에 보이는 계좌로 직접 보내 주시면 운영자가 통장을 확인합니다. 카드 결제는 받지 않습니다.");
    expect(rules(book({ format: "ebook" }) as never)[4]).toBe("수수료는 판매자가 냅니다. 내실 돈은 책값뿐입니다.");
  });
});

describe("책 한 권 화면", () => {
  async function page(slug = "jakshim-1") {
    const { default: Page } = await import("@/app/books/[slug]/page");
    return html(renderToStaticMarkup(await Page({ params: Promise.resolve({ slug }) })));
  }

  it("신청 가능: 세션 번호로 읽고, 가격·목표·수량·합계·규칙·동의(label 감싸기)·숨은 칸", async () => {
    m.getPublicBook.mockResolvedValue(okBook());
    const p = await page();
    expect(m.getPublicBook).toHaveBeenCalledWith({ slug: "jakshim-1", viewerId: USER });
    expect(p).toContain('<main id="main-content" tabindex="-1" class="ds-main ds-main--keep-all">');
    expect(p).toContain('<span aria-current="page">작심천일 여정 기록집</span>');
    expect(p).toContain('<p class="ds-mp-price">18,000원 <small>/ 1권</small></p>');
    expect(p).toContain('aria-label="목표 100권 중 62권 입금 확인, 62%"');
    expect(p).toContain("남은 수량 159권.");
    expect(p).toContain("이미 2권을 신청하셔서 3권까지 더 신청할 수 있습니다.");
    expect([...p.matchAll(/<option value="(\d+)"/g)].map((x) => x[1])).toEqual(["1", "2", "3"]);
    expect(p).toContain("<dt>책값 18,000원 × 1권</dt><dd>18,000원</dd><dt>배송비</dt><dd>3,000원</dd>");
    expect(p).toContain('<dd class="ds-mp-total">21,000원</dd>');
    const check = p.match(/<label class="ds-mp-check"><input [^>]*\/> <span>위 내용에 동의합니다<\/span><\/label>/)?.[0] ?? "";
    for (const a of [/type="checkbox"/, /name="agree"/, /required=""/]) expect(check).toMatch(a);
    expect(p).toContain(`name="campaignId" value="${CAMP}"`);
    expect(p).toContain('name="policyVersion" value="dec002-003-20261209"');
    expect(p).toMatch(/name="idempotencyKey" value="[0-9a-f-]{36}"/);
    expect(p).not.toMatch(/name="(userId|user_id)"/);
    expect(p).toContain("1권 신청하기");
  });

  it("로그인 전은 로그인 단추(돌아올 곳), 회원 번호 없이 읽음", async () => {
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    m.getPublicBook.mockResolvedValue(okBook(book({}, [camp({ my_held_qty: null })])));
    const p = await page();
    expect(m.getPublicBook).toHaveBeenCalledWith({ slug: "jakshim-1", viewerId: null });
    expect(p).toContain('href="/login?returnTo=%2Fbooks%2Fjakshim-1">로그인하고 신청하기');
    expect(p).not.toContain("ds-mp-sum");
  });

  it("승인 대기·꺼짐·1인 최대·매진·모집 끝 안내", async () => {
    m.viewer = { kind: "member", userId: USER, approval: "pending", roles: ["member"] };
    m.getPublicBook.mockResolvedValue(okBook());
    expect(await page()).toContain("회원 승인 뒤 신청할 수 있습니다");
    m.viewer = { ...MEMBER };
    m.getPublicBook.mockResolvedValue(okBook(book(), false));
    expect(await page()).toContain("지금은 신청을 받지 않습니다");
    m.getPublicBook.mockResolvedValue(okBook(book({}, [camp({ my_held_qty: 5 })])));
    expect(await page()).toContain("1인 최대 5권까지 신청할 수 있습니다");
    m.getPublicBook.mockResolvedValue(okBook(book({}, [camp({ remaining_qty: 0 })])));
    expect(await page()).toContain("남은 수량이 없습니다");
    m.getPublicBook.mockResolvedValue(okBook(book({}, [camp({ recruitment_status: "closed" })])));
    expect(await page()).toContain("모집이 끝났습니다");
  });

  it("없는 책은 404, 읽기 실패는 잠시 뒤 안내", async () => {
    m.getPublicBook.mockResolvedValue({ status: "not_found" });
    await expect(page()).rejects.toThrow("NOT_FOUND");
    m.getPublicBook.mockResolvedValue({ status: "unavailable" });
    expect(await page()).toContain("책 정보를 잠시 불러오지 못했습니다");
  });

  it("전자책은 배송비 없음, 목표가 없으면 입금 확인 수량만", async () => {
    m.getPublicBook.mockResolvedValue(okBook(book({ format: "ebook" }, [camp({ min_goal_qty: null })])));
    const p = await page();
    expect(p).toContain("전자책 · 함께 만드는 책");
    expect(p).toContain("<dt>배송비</dt><dd>없음(전자책)</dd>");
    expect(p).toContain("<dt>배송비</dt><dd>없음</dd>");
    expect(p).toContain("<p><strong>62권</strong> 입금 확인</p>");
    expect(p).not.toContain("ds-mp-goal-bar");
  });
});

describe("책과 참여 목록 /books", () => {
  async function list() {
    const { default: Page } = await import("@/app/books/page");
    return html(renderToStaticMarkup(await Page()));
  }
  it("공개된 책이 있으면 목록(회원 번호 없이 읽음), 없거나 실패면 예전 빈 상태 그대로", async () => {
    m.listPublicBooks.mockResolvedValue({ status: "ok", books: [book()], transactions_live: false });
    const p = await list();
    expect(m.listPublicBooks).toHaveBeenCalledWith({ viewerId: null });
    expect(p).toContain('<a href="/books/jakshim-1">작심천일 여정 기록집</a> <span class="ds-tag">종이책</span>');
    expect(p).not.toContain("아직 공개된 책이 없습니다.");
    m.listPublicBooks.mockResolvedValue({ status: "ok", books: [], transactions_live: false });
    expect(await list()).toContain("아직 공개된 책이 없습니다.");
    m.listPublicBooks.mockResolvedValue({ status: "unavailable" });
    expect(await list()).toContain("<span class=\"ds-nowrap\">신청·</span><span class=\"ds-nowrap\">입금·</span>외부 펀딩은 아직 연결되지 않았습니다");
  });
  it("빈 상태 안내는 가입이 열린 지금과 맞게: 구매 신청만 안 받고, 가입·로그인 고리(돌아올 곳 /books)", async () => {
    m.listPublicBooks.mockResolvedValue({ status: "ok", books: [], transactions_live: false });
    const p = await list();
    expect(p).not.toContain("회원 가입을 접수하지 않습니다");
    expect(p).toContain("현재 구매 신청은 받지 않습니다.");
    // 낱말 단위 줄바꿈(다른 공개 화면과 같이)과 가운뎃점이 줄 머리로 가지 않게 앞 조각과 묶기
    expect(p).toContain('<main id="main-content" tabindex="-1" class="ds-main ds-main--keep-all">');
    expect(p).toContain('<span class="ds-nowrap">취소·</span>환불 정책은');
    expect(p).toContain('회원 가입과 로그인은 지금도 할 수 있습니다. <a class="ds-text-link" href="/login?mode=signup&amp;returnTo=%2Fbooks">회원가입</a> 또는 <a class="ds-text-link" href="/login?returnTo=%2Fbooks">로그인</a>');
  });
});

describe("신청 서버 동작", () => {
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  const prev = { seq: 0, tone: null, message: null };
  const FORM = { campaignId: CAMP, quantity: "2", idempotencyKey: "k-1234567890abcdef", policyVersion: "dec002-003-20261209", slug: "jakshim-1", userId: "99999999-9999-4999-8999-999999999999" };

  it("세션 번호로 신청, 성공하면 입금 안내로(?notice=applied)", async () => {
    m.applyParticipation.mockResolvedValue({ ok: true, replay: false, message: "", order: { id: "33333333-3333-4333-8333-333333333333" } });
    const { applyParticipationAction } = await import("@/app/me/_participation/actions");
    await expect(applyParticipationAction(prev, fd(FORM))).rejects.toMatchObject({ to: "/me/participations/33333333-3333-4333-8333-333333333333?notice=applied" });
    expect(m.applyParticipation).toHaveBeenCalledWith({ userId: USER, campaignId: CAMP, quantity: 2, idempotencyKey: "k-1234567890abcdef", policyVersion: "dec002-003-20261209" });
    expect(m.revalidatePath).toHaveBeenCalledWith("/books/jakshim-1");
  });

  it("서버 거절 문장 그대로, 승인 회원 아니면 부르지 않음", async () => {
    const { applyParticipationAction } = await import("@/app/me/_participation/actions");
    m.applyParticipation.mockResolvedValue({ ok: false, code: "SOLD_OUT", status: 409, message: "남은 수량은 1권입니다.", order: null, detail: null });
    expect(await applyParticipationAction(prev, fd(FORM))).toEqual({ seq: 1, tone: "error", message: "남은 수량은 1권입니다." });
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    m.applyParticipation.mockReset();
    expect((await applyParticipationAction(prev, fd(FORM))).message).toBe("로그인한 승인 회원만 처리할 수 있습니다.");
    expect(m.applyParticipation).not.toHaveBeenCalled();
  });
});
