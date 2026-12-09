/**
 * BE-BOOKS-PUBLIC-READ 순수 로직: slug 검사, 실패는 unavailable, 내 수량 셈, 받은 값 검사, 신청 SQL과 같은 상태 셋.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  getPublicBook,
  isBookSlug,
  listPublicBooks,
  parseCampaignRow,
  parseCounts,
  parseHeldQty,
  QTY_HOLDING_ORDER_STATUSES,
  type CampaignRow,
  type PublicBooksDeps,
} from "@/server/books/public-core";

const BOOK = { id: "b1", slug: "wonder", title: "원더풀", format: "print" as const, description: null };
const CAMP: CampaignRow = {
  id: "c1",
  book_id: "b1",
  channel: "direct",
  external_url: null,
  recruitment_status: "open",
  opens_at: "2026-12-01T00:00:00Z",
  closes_at: "2026-12-31T00:00:00Z",
  payment_deadline_at: "2026-12-30T00:00:00Z",
  unit_price_krw: 15000,
  shipping_fee_krw: 3000,
  min_goal_qty: 10,
  max_qty: null,
  per_user_limit: 5,
};
const VIEWER = "00000000-0000-4000-8000-000000000001";

function fake(over: Partial<PublicBooksDeps> = {}) {
  const calls = { member: 0, counts: 0, live: 0, heldArgs: [] as string[][] };
  const deps: PublicBooksDeps = {
    readBooks: async ({ slug }) => (slug && slug !== BOOK.slug ? [] : [BOOK]),
    readCampaigns: async () => [CAMP],
    counts: async () => {
      calls.counts++;
      return { verified_qty: 2, remaining_qty: 7 };
    },
    heldQty: async (userId, campaignId) => {
      calls.member++;
      calls.heldArgs.push([userId, campaignId]);
      return campaignId === "c1" ? 3 : 0;
    },
    transactionsLive: async () => {
      calls.live++;
      return false;
    },
    ...over,
  };
  return { deps, calls };
}

describe("책 한 권", () => {
  it("틀린 slug는 DB를 부르지 않고 not_found", async () => {
    const { deps, calls } = fake({ readBooks: async () => { throw new Error("불리면 안 됨"); } });
    for (const s of ["", "A-b", "a_b", "-a", "a--b", "a".repeat(101)]) expect(await getPublicBook(deps, { slug: s })).toEqual({ status: "not_found" });
    expect(calls.counts + calls.live).toBe(0);
    expect(isBookSlug("wonder-print-2")).toBe(true);
  });
  it("max_qty가 없으면 남은 수량 null(요약 값이 와도), 비로그인은 내 수량 null·회원 목록 안 부름", async () => {
    const { deps, calls } = fake();
    const out = await getPublicBook(deps, { slug: "wonder" });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.book.campaigns[0]).toMatchObject({ verified_qty: 2, remaining_qty: null, my_held_qty: null });
    expect(calls.member).toBe(0);
  });
  it("로그인: 캠페인마다 내 수량 함수를 (회원 번호, 캠페인 번호)로 불러 그대로 싣는다", async () => {
    const { deps, calls } = fake();
    const out = await getPublicBook(deps, { slug: "wonder", viewerId: VIEWER });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.book.campaigns[0]!.my_held_qty).toBe(3);
    expect(calls.heldArgs).toEqual([[VIEWER, "c1"]]);
  });
  it("로그인했어도 캠페인이 없으면 내 수량 함수를 부르지 않는다", async () => {
    const { deps, calls } = fake({ readCampaigns: async () => [] });
    const out = await getPublicBook(deps, { slug: "wonder", viewerId: VIEWER });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.book.campaigns).toEqual([]);
    expect(calls.member).toBe(0);
  });
  it("회원 번호 모양이 틀리면 비로그인처럼(회원 목록 안 부름)", async () => {
    const { deps, calls } = fake();
    await getPublicBook(deps, { slug: "wonder", viewerId: "not-a-uuid" });
    expect(calls.member).toBe(0);
  });
  it("어느 한 읽기라도 실패하면 unavailable(빈 책처럼 보이지 않음)", async () => {
    for (const k of ["readBooks", "readCampaigns", "counts", "heldQty"] as const) {
      const { deps } = fake({ [k]: async () => { throw new Error("x"); } });
      expect(await getPublicBook(deps, { slug: "wonder", viewerId: VIEWER })).toEqual({ status: "unavailable" });
    }
  });
  it("외부 펀딩이 아니면 external_url은 늘 null", async () => {
    const { deps } = fake({ readCampaigns: async () => [{ ...CAMP, external_url: "https://x.test" }] });
    const out = await getPublicBook(deps, { slug: "wonder" });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.book.campaigns[0]!.external_url).toBeNull();
  });
});

describe("목록", () => {
  it("책이 없으면 빈 목록(캠페인·요약 안 부름)", async () => {
    const { deps, calls } = fake({ readBooks: async () => [] });
    expect(await listPublicBooks(deps)).toEqual({ status: "ok", books: [], transactions_live: false });
    expect(calls.counts).toBe(0);
  });
  it("50권 넘게 와도 50권까지", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...BOOK, id: `b${i}`, slug: `w-${i}` }));
    const { deps } = fake({ readBooks: async () => many, readCampaigns: async () => [] });
    const out = await listPublicBooks(deps);
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.books).toHaveLength(50);
  });
});

describe("받은 값 검사", () => {
  it("요약은 두 칸만 꺼내고 모양이 다르면 null", () => {
    expect(parseCounts({ ok: true, applied_qty: 9, verified_qty: 3, remaining: 4, goal: {} })).toEqual({ verified_qty: 3, remaining_qty: 4 });
    expect(parseCounts({ ok: true, verified_qty: 3, remaining: null })).toEqual({ verified_qty: 3, remaining_qty: null });
    expect(parseCounts({ ok: false, code: "NOT_OPEN" })).toBeNull();
    expect(parseCounts({ ok: true, verified_qty: "3", remaining: 1 })).toBeNull();
  });
  it("내 수량·캠페인 줄 모양이 다르면 null", () => {
    expect(parseHeldQty(0)).toBe(0);
    expect(parseHeldQty(3)).toBe(3);
    expect(parseHeldQty("3")).toBe(3);
    for (const v of [null, undefined, -1, 1.5, "1.5", "-1", "", "abc", {}, [], Number.NaN]) expect(parseHeldQty(v), String(v)).toBeNull();
    expect(parseCampaignRow({ ...CAMP, recruitment_status: "weird" })).toBeNull();
    expect(parseCampaignRow({ ...CAMP, shipping_fee_krw: "3000" })).toBeNull();
    expect(parseCampaignRow(CAMP)).toEqual(CAMP);
  });
});

describe("신청 규칙과 같은 상태 셋", () => {
  it("최신 신청 함수(R3)의 1인 상한 셈과 같은 목록", () => {
    const sql = readFileSync("supabase/migrations/20261209210000_participation_member_r3.sql", "utf8");
    const want = `o.order_status in (${QTY_HOLDING_ORDER_STATUSES.map((s) => `'${s}'`).join(", ")})`;
    const userQty = sql.slice(sql.indexOf("into v_user_qty"), sql.indexOf("if v_user_qty + p_quantity"));
    expect(userQty).toContain(want);
  });
  it("내 수량 함수(MEMBER-HELD-QTY)도 같은 목록", () => {
    const sql = readFileSync("supabase/migrations/20261209240000_participation_member_held_qty.sql", "utf8");
    expect(sql).toContain(`o.order_status in (${QTY_HOLDING_ORDER_STATUSES.map((s) => `'${s}'`).join(", ")})`);
  });
});
