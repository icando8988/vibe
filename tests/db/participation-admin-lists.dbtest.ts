/**
 * BE-ADMIN-PARTICIPATION-API 관리자 캠페인 목록·신청 거르기·실패 알림 다시 보내기
 * (20261209180000_participation_admin_lists_retry.sql). 실거래 스위치는 그대로 꺼짐(DB 함수만 시험).
 * 운영 적용 준비물(supabase/operations/participation-admin-lists/) 왕복도 여기서 실제로 돌린다.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209180000_participation_admin_lists_retry.sql";
const MIG = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-admin-lists", n), "utf8");

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad61",
  HALF: "00000000-0000-4000-8000-00000000ad62",
  A: "00000000-0000-4000-8000-0000000006a1",
  B: "00000000-0000-4000-8000-0000000006b1",
  C: "00000000-0000-4000-8000-0000000006c1",
} as const;

interface Res {
  ok: boolean;
  code: string | null;
  message: string;
  replay: boolean;
  detail: Record<string, unknown> | null;
  order: { id: string; version: number } | null;
}

let keySeq = 0;
const newKey = () => `al-key-${String(++keySeq).padStart(13, "0")}`;
let bookId = "";

async function svc(fn: string, params: unknown[]): Promise<Res> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r as Res;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  return (await run(db, null, null, sql, params)).rows[0] ?? {};
}
const ver = async (id: string) => Number((await one("select version from public.orders where id = $1", [id])).version);

async function newCampaign(opts: { goal?: number; closesIn?: string; title?: string } = {}): Promise<string> {
  let book = bookId;
  if (opts.title) {
    const b = await db.query(
      `insert into public.books (project_id, slug, title, format, publication_status)
       select project_id, 'al-' || gen_random_uuid(), $1, 'print', 'published' from public.books where id = $2 returning id`,
      [opts.title, bookId],
    );
    book = String(b.rows[0]!.id);
  }
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100, $2, now() - interval '1 hour', now() + $3::interval, 'approved', 'open') returning id`,
    [book, opts.goal ?? 10, opts.closesIn ?? "10 days"],
  );
  return String(r.rows[0]!.id);
}
const apply = async (u: string, c: string, q = 1) => (await svc("participation_apply", [u, c, q, newKey(), P.version])).order!.id;
const verify = async (id: string, krw = 18000) => svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), krw, "대사"]);
const report = async (id: string) => svc("participation_report_payment", [U.A, id, await ver(id), null]);
/** 입금 확인 뒤 회원 취소 → 취소 요청 */
const cancelRequested = async (c: string) => {
  const id = await apply(U.C, c);
  await verify(id);
  expect((await svc("participation_cancel", [U.C, id, await ver(id), null])).ok).toBe(true);
  return id;
};
const adminCancel = async (id: string) => svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "관리자 취소"]);
const refundStep = async (id: string, step: string, note: string | null = null) =>
  svc("participation_admin_refund_step", [U.ADMIN, id, await ver(id), step, null, note]);
/** 입금 전 신청을 기한 지남으로 */
const expiredOrder = async (c: string) => {
  const id = await apply(U.A, c);
  await exec(db, `update public.orders set expires_at = now() - interval '1 second' where id = '${id}'`);
  await svc("participation_expire_due", []);
  return id;
};
const campaigns = async (actor: string = U.ADMIN) => svc("participation_admin_list_campaigns", [actor]);
const search = (o: { campaign?: string | null; filter?: string | null; from?: string | null; to?: string | null; limit?: number | null;
  offset?: number | null; actor?: string } = {}) =>
  svc("participation_admin_search_orders", [o.actor ?? U.ADMIN, o.campaign ?? null, o.filter === undefined ? "all" : o.filter,
    o.from ?? null, o.to ?? null, o.limit === undefined ? 50 : o.limit, o.offset === undefined ? 0 : o.offset]);
const retry = (id: string, reason: string | null = "메일 서버 복구", actor: string = U.ADMIN) =>
  svc("notification_outbox_admin_retry", [actor, id, reason]);
const ids = (r: Res) => ((r.detail!.items as { id: string }[]) ?? []).map((x) => x.id);

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.HALF}', now()), ('${U.A}', now()), ('${U.B}', now()), ('${U.C}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.HALF}', '${U.A}', '${U.B}', '${U.C}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin'), ('${U.HALF}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('al', 'AL', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'al-print', '기본 책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("권한", () => {
  it("API 세 개는 service_role만 실행, 내부 함수(줄 모양)는 아무도 직접 못 부름", async () => {
    for (const fn of [
      "public.participation_admin_list_campaigns(uuid)",
      "public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)",
      "public.notification_outbox_admin_retry(uuid, uuid, text)",
    ]) {
      for (const [role, want] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
        expect((await one("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn])).v, `${role} ${fn}`).toBe(want);
      }
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await one("select has_function_privilege($1, 'public.participation_admin_order_json(public.orders)', 'EXECUTE') v", [role])).v)
        .toBe(false);
    }
  });
  it("승인 안 된 관리자는 FORBIDDEN(세 함수 모두)", async () => {
    expect((await campaigns(U.HALF)).code).toBe("FORBIDDEN");
    expect((await search({ actor: U.HALF })).code).toBe("FORBIDDEN");
    expect((await retry("00000000-0000-4000-8000-000000000001", "x", U.HALF)).code).toBe("FORBIDDEN");
  });
});

describe("1. 캠페인 목록과 현황 숫자", () => {
  it("캠페인마다 신청·입금·취소·환불 수, 목표 대비 수량, 처리할 일·문제 합계, 전체 합계", async () => {
    const c = await newCampaign({ goal: 5, title: "현황 책" });
    const unpaid = await apply(U.A, c, 1);
    const reported = await apply(U.A, c, 1);
    await report(reported);
    const verified = await apply(U.B, c, 2);
    await verify(verified, 33000);
    const mismatch = await apply(U.B, c, 1);
    await verify(mismatch, 1000);
    const cancelled = await apply(U.A, c, 1);
    await svc("participation_cancel", [U.A, cancelled, await ver(cancelled), null]);
    const refunding = await apply(U.B, c, 1);
    await verify(refunding);
    await svc("participation_admin_cancel_order", [U.ADMIN, refunding, await ver(refunding), "관리자 취소"]);
    await cancelRequested(c); // 입금 확인 1개 + 취소 요청
    const processing = await apply(U.C, c);
    await verify(processing);
    await adminCancel(processing);
    await refundStep(processing, "start");
    const rejected = await apply(U.C, c);
    await verify(rejected);
    await adminCancel(rejected);
    await refundStep(rejected, "reject", "계좌 없음");
    await expiredOrder(c);

    const r = await campaigns();
    expect(r).toMatchObject({ ok: true, code: null });
    const card = (r.detail!.campaigns as Record<string, unknown>[]).find((x) => x.id === c)!;
    // 신청 수량(진행·취소 요청·완료) = 입금 전 1 + 알림 1 + 확인 2 + 금액 다름 1 + 취소 요청 1 = 6, 입금 확인 = 2 + 1 = 3
    expect(card).toMatchObject({
      book_title: "현황 책", recruitment_status: "open", min_goal_qty: 5, max_qty: 100,
      applied_qty: 6, verified_qty: 3, remaining_qty: 94, goal_reached: false, recruitment_ended: false, shortfall_candidate: false,
      todo: 4, problem: 2,
    });
    expect(card.counts).toEqual({
      orders_total: 10, awaiting_payment: 1, payment_reported: 1, verified: 2, mismatch: 1, cancellation_requested: 1,
      cancelled: 4, expired: 1, refund_requested: 1, refund_processing: 1, refund_completed: 0, refund_rejected: 1,
    });
    expect(unpaid).toBeTruthy();
    const totals = r.detail!.totals as Record<string, number>;
    expect(totals.todo).toBeGreaterThanOrEqual(2);
    expect(totals.problem).toBeGreaterThanOrEqual(1);
    expect(totals.campaigns).toBe((r.detail!.campaigns as unknown[]).length);
    expect(r.detail).toHaveProperty("notifications_failed");
    expect(r.detail).toHaveProperty("notifications_pending");
  });

  it("마감 지나고 입금 확인 수량 < 목표면 미달 후보, 마감이 가까운 순, 외부 판매 캠페인은 빠짐", async () => {
    const late = await newCampaign({ goal: 5, closesIn: "30 days" });
    const soon = await newCampaign({ goal: 5, closesIn: "2 days" });
    const ended = await newCampaign({ goal: 5 });
    await apply(U.A, ended, 1);
    await exec(db, `update public.campaigns set opens_at = now() - interval '3 days', closes_at = now() - interval '1 second' where id = '${ended}'`);
    const ext = await db.query(
      `insert into public.campaigns (book_id, channel, external_url) values ($1, 'external', 'https://example.com/x') returning id`, [bookId]);
    const list = (await campaigns()).detail!.campaigns as Record<string, unknown>[];
    const order = list.map((x) => x.id);
    expect(order.indexOf(ended)).toBeLessThan(order.indexOf(soon));
    expect(order.indexOf(soon)).toBeLessThan(order.indexOf(late));
    expect(order).not.toContain(String(ext.rows[0]!.id));
    expect(list.find((x) => x.id === ended)).toMatchObject({ recruitment_ended: true, shortfall_candidate: true, verified_qty: 0 });
    expect(list.find((x) => x.id === soon)).toMatchObject({ shortfall_candidate: false });
  });
});

describe("2. 신청 목록 서버 거르기", () => {
  let c = "";
  const o: Record<string, string> = {};
  beforeAll(async () => {
    c = await newCampaign({ goal: 50, title: "거르기 책" });
    o.unpaid = await apply(U.A, c);
    o.reported = await apply(U.A, c);
    await report(o.reported);
    o.verified = await apply(U.B, c);
    await verify(o.verified);
    o.mismatch = await apply(U.B, c);
    await verify(o.mismatch, 500);
    o.cancelled = await apply(U.A, c);
    await svc("participation_cancel", [U.A, o.cancelled, await ver(o.cancelled), null]);
    o.refund = await apply(U.B, c);
    await verify(o.refund);
    await svc("participation_admin_cancel_order", [U.ADMIN, o.refund, await ver(o.refund), "취소"]);
    o.rejected = await apply(U.B, c);
    await verify(o.rejected);
    await svc("participation_admin_cancel_order", [U.ADMIN, o.rejected, await ver(o.rejected), "취소"]);
    await svc("participation_admin_refund_step", [U.ADMIN, o.rejected, await ver(o.rejected), "reject", null, "계좌 없음"]);
    o.canreq = await cancelRequested(c);
    o.expired = await expiredOrder(c);
    // 신청 시각을 하루씩 벌려 기간·순서를 분명히(소유자 SQL, 시험 바탕만)
    let day = 9;
    await exec(db, "alter table public.orders disable trigger user");
    for (const k of ["expired", "canreq", "unpaid", "reported", "verified", "mismatch", "cancelled", "refund", "rejected"]) {
      await exec(db, `update public.orders set created_at = timestamptz '2026-12-01 00:00+09' + interval '${day--} days' where id = '${o[k]}'`);
    }
    await exec(db, "alter table public.orders enable trigger user");
  });

  it("칩마다 맞는 신청만, 최근 신청 순, 칩 수는 같은 캠페인·기간 기준", async () => {
    const want: Record<string, string[]> = {
      all: ["expired", "canreq", "unpaid", "reported", "verified", "mismatch", "cancelled", "refund", "rejected"],
      todo: ["canreq", "reported", "refund"],
      problem: ["mismatch", "rejected"],
      unpaid: ["unpaid"],
      verified: ["canreq", "verified"],
      cancelled: ["expired", "cancelled", "refund", "rejected"],
      refund: ["refund", "rejected"],
    };
    for (const [filter, keys] of Object.entries(want)) {
      const r = await search({ campaign: c, filter });
      expect(r.ok, filter).toBe(true);
      expect(ids(r), filter).toEqual(keys.map((k) => o[k]));
      expect(r.detail).toMatchObject({ total: keys.length, has_more: false, filter });
    }
    const r = await search({ campaign: c });
    const counts = { all: 9, todo: 3, problem: 2, unpaid: 1, verified: 2, cancelled: 4, refund: 2 };
    expect(r.detail!.filter_counts).toEqual(counts);
    // 칩 숫자는 고른 칩과 상관없이 같은 캠페인·기간 전체 기준
    expect((await search({ campaign: c, filter: "todo" })).detail!.filter_counts).toEqual(counts);
    const row = (r.detail!.items as Record<string, unknown>[]).find((x) => x.id === o.mismatch)!;
    expect(row).toMatchObject({ campaign_id: c, book_title: "거르기 책", received_krw: 500, payment_status: "mismatch" });
    // refund_account_submitted: ADMIN-LIST-COLUMNS(230000)에서 더한 칸
    expect(Object.keys(row).sort()).toEqual([
      "book_title", "campaign_id", "can_record_late_payment", "can_reopen_refund", "created_at", "display_name", "expires_at",
      "fulfillment_status", "has_rejected_refund", "id", "member_note", "order_status", "payment_status", "quantity", "received_krw",
      "refund", "refund_account_submitted", "refund_status", "refundable_krw", "refunded_krw", "total_krw", "user_id", "version",
    ]);
  });

  it("기간(시작 포함, 끝 제외)·쪽 나누기·캠페인 없음(전체)", async () => {
    // rejected 12-02 · refund 12-03 · cancelled 12-04 · mismatch 12-05 · verified 12-06 · reported 12-07 · unpaid 12-08 · canreq 12-09 · expired 12-10
    // [12-04, 12-06) = cancelled(시작 포함) · mismatch, verified(12-06 0시)는 끝이라 빠짐
    const r = await search({ campaign: c, from: "2026-12-04 00:00+09", to: "2026-12-06 00:00+09" });
    expect(ids(r)).toEqual([o.mismatch, o.cancelled]);
    expect(r.detail!.total).toBe(2);
    expect(r.detail!.filter_counts).toMatchObject({ all: 2, problem: 1, cancelled: 1 });
    expect(ids(await search({ campaign: c, from: "2026-12-07 00:00+09" }))).toEqual([o.expired, o.canreq, o.unpaid, o.reported]);
    expect(ids(await search({ campaign: c, to: "2026-12-03 00:00+09" }))).toEqual([o.rejected]);
    const p1 = await search({ campaign: c, limit: 3, offset: 0 });
    const p2 = await search({ campaign: c, limit: 3, offset: 3 });
    const p3 = await search({ campaign: c, limit: 3, offset: 6 });
    expect([...ids(p1), ...ids(p2), ...ids(p3)]).toEqual(ids(await search({ campaign: c })));
    expect([p1.detail!.has_more, p2.detail!.has_more, p3.detail!.has_more]).toEqual([true, true, false]);
    expect(p3.detail).toMatchObject({ total: 9, limit: 3, offset: 6 });
    const all = await search({ limit: 200 });
    expect(ids(all)).toEqual(expect.arrayContaining(Object.values(o)));
    expect(Number(all.detail!.total)).toBeGreaterThan(9);
  });

  it("잘못된 입력은 INVALID_INPUT(거르기 이름·개수·건너뛰기·기간 거꾸로·NULL)", async () => {
    for (const bad of [
      { filter: "nope" }, { limit: 0 }, { limit: 201 }, { limit: null }, { offset: -1 }, { offset: 100001 }, { offset: null },
      { from: "2026-12-05", to: "2026-12-05" }, { from: "2026-12-06", to: "2026-12-05" },
    ]) {
      expect((await search({ campaign: c, ...bad })).code, JSON.stringify(bad)).toBe("INVALID_INPUT");
    }
    expect((await search({ campaign: c, filter: null })).ok).toBe(true); // NULL은 all
  });
});

describe("4. 신청 줄의 반려 기록·돌려줄 돈·단추 조건", () => {
  const row = async (c: string, id: string) =>
    ((await search({ campaign: c, limit: 200 })).detail!.items as Record<string, unknown>[]).find((x) => x.id === id)!;
  const flags = async (c: string, id: string) => {
    const r = await row(c, id);
    return {
      has_rejected_refund: r.has_rejected_refund, refunded_krw: r.refunded_krw, refundable_krw: r.refundable_krw,
      can_reopen_refund: r.can_reopen_refund, can_record_late_payment: r.can_record_late_payment,
    };
  };
  const reopen = async (id: string) => svc("participation_admin_reopen_refund", [U.ADMIN, id, await ver(id), "계좌 확인됨"]);
  const late = async (id: string, krw: number) =>
    svc("participation_admin_record_late_payment", [U.ADMIN, id, await ver(id), krw, null, "늦은 입금"]);
  const complete = async (id: string) => {
    await refundStep(id, "start");
    return svc("participation_admin_refund_step", [U.ADMIN, id, await ver(id), "complete", "지급-1", null]);
  };

  it("반려 → 반려 취소 → 완료 → 늦은 돈 → 완료 → (반려 뒤 늦은 돈 환불 끝) 반려분 다시 접수: 칸 값과 실제 함수 결과가 맞는다", async () => {
    const c = await newCampaign({ title: "반려 칸 책" });
    const id = await apply(U.C, c);
    await verify(id);
    expect(await flags(c, id)).toEqual({
      has_rejected_refund: false, refunded_krw: 0, refundable_krw: 18000, can_reopen_refund: false, can_record_late_payment: false,
    });
    await adminCancel(id);
    await refundStep(id, "reject", "계좌 없음");
    expect(await flags(c, id)).toEqual({
      has_rejected_refund: true, refunded_krw: 0, refundable_krw: 18000, can_reopen_refund: true, can_record_late_payment: true,
    });
    // 반려 뒤 늦은 돈 → 그 환불만 끝남 → 환불 상태 completed지만 반려분 18,000원이 남음 → 반려 취소 단추 보임
    expect((await late(id, 2000)).ok).toBe(true);
    expect(await flags(c, id)).toMatchObject({ can_reopen_refund: false, can_record_late_payment: false }); // 환불 접수 중
    expect((await complete(id)).ok).toBe(true);
    expect(await flags(c, id)).toEqual({
      has_rejected_refund: true, refunded_krw: 2000, refundable_krw: 18000, can_reopen_refund: true, can_record_late_payment: true,
    });
    expect((await reopen(id))).toMatchObject({ ok: true, detail: { amount_krw: 18000 } });
    expect((await complete(id)).ok).toBe(true);
    expect(await flags(c, id)).toEqual({
      has_rejected_refund: true, refunded_krw: 20000, refundable_krw: 0, can_reopen_refund: false, can_record_late_payment: true,
    });
    expect((await reopen(id)).code).toBe("CONFLICT"); // 칸이 false면 실제로도 안 됨
  });

  it("반려 없이 끝난 환불은 반려 취소 단추 없음(실제 함수도 INVALID_TRANSITION), 늦은 돈 단추는 있음", async () => {
    const c = await newCampaign();
    const id = await apply(U.C, c);
    await verify(id);
    await adminCancel(id);
    expect((await complete(id)).ok).toBe(true);
    expect(await flags(c, id)).toEqual({
      has_rejected_refund: false, refunded_krw: 18000, refundable_krw: 0, can_reopen_refund: false, can_record_late_payment: true,
    });
    expect((await reopen(id)).code).toBe("INVALID_TRANSITION");
    // 돌려줄 돈이 남아도(소유자가 입금 기록을 직접 넣은 경우) 반려 기록이 없으면 반려 취소 단추 없음
    await exec(db, `insert into public.payment_records (order_id, expected_krw, received_krw, status, verified_by, verified_at)
      values ('${id}', 18000, 1000, 'mismatch', '${U.ADMIN}', now())`);
    expect(await flags(c, id)).toMatchObject({ refundable_krw: 1000, can_reopen_refund: false });
    expect((await reopen(id)).code).toBe("INVALID_TRANSITION");
    expect((await late(id, 1000)).ok).toBe(true);
  });

  it("입금 전 취소·기한 지남(환불 없음)은 두 단추 모두 없음, 실제 함수도 거절", async () => {
    const c = await newCampaign();
    const exp = await expiredOrder(c);
    expect(await flags(c, exp)).toEqual({
      has_rejected_refund: false, refunded_krw: 0, refundable_krw: 0, can_reopen_refund: false, can_record_late_payment: false,
    });
    expect((await late(exp, 1000)).code).toBe("INVALID_TRANSITION");
    expect((await reopen(exp)).code).toBe("INVALID_TRANSITION");
  });
});

describe("3. 실패 알림 다시 보내기", () => {
  async function failedItem(): Promise<string> {
    const c = await newCampaign();
    const id = await apply(U.A, c);
    const n = await one("select id from public.notification_outbox where order_id = $1 order by seq limit 1", [id]);
    await exec(db, `update public.notification_outbox set status = 'failed', attempts = 2, last_error = '메일 서버 응답 없음' where id = '${n.id}'`);
    return String(n.id);
  }
  const status = async (id: string) => one("select status, attempts, last_error from public.notification_outbox where id = $1", [id]);

  it("실패 → 보낼 차례, 횟수·오류 기록은 그대로, 감사 기록, 3번까지, 넘으면 CONFLICT", async () => {
    const id = await failedItem();
    const r = await retry(id, " 메일 서버 복구 ");
    expect(r).toMatchObject({ ok: true, replay: false, detail: { id, status: "pending", retry_count: 1, retry_max: 3 } });
    expect(await status(id)).toEqual({ status: "pending", attempts: 2, last_error: "메일 서버 응답 없음" });
    const audit = await one("select reason, detail from public.audit_events where action = 'notification.retry' and target_id = $1", [id]);
    expect(audit.reason).toBe("메일 서버 복구");
    expect(audit.detail).toMatchObject({ attempts: 2, last_error: "메일 서버 응답 없음", retry_no: 1 });
    // 보낼 차례에서 또 누르면 그대로(replay), 횟수 안 늘어남
    expect(await retry(id)).toMatchObject({ ok: true, replay: true, detail: { retry_count: 1 } });
    for (const n of [2, 3]) {
      await exec(db, `update public.notification_outbox set status = 'failed' where id = '${id}'`);
      expect((await retry(id)).detail).toMatchObject({ retry_count: n });
    }
    await exec(db, `update public.notification_outbox set status = 'failed' where id = '${id}'`);
    expect(await retry(id)).toMatchObject({ ok: false, code: "CONFLICT", detail: { retry_count: 3, retry_max: 3 } });
    expect((await status(id)).status).toBe("failed");
    expect(Number((await one("select count(*) n from public.audit_events where action = 'notification.retry' and target_id = $1", [id])).n)).toBe(3);
  });

  it("보낸 알림·취소한 알림은 INVALID_TRANSITION, 사유 없음·501자·번호 없음·모르는 번호는 INVALID_INPUT", async () => {
    const sent = await failedItem();
    await exec(db, `update public.notification_outbox set status = 'pending' where id = '${sent}';
      update public.notification_outbox set status = 'sent', sent_at = now() where id = '${sent}'`);
    expect((await retry(sent)).code).toBe("INVALID_TRANSITION");
    const cancelled = await failedItem();
    expect((await svc("notification_outbox_admin_cancel", [U.ADMIN, cancelled, "중복"])).ok).toBe(true);
    expect((await retry(cancelled)).code).toBe("INVALID_TRANSITION");
    const id = await failedItem();
    expect((await retry(id, null)).code).toBe("INVALID_INPUT");
    expect((await retry(id, "  ")).code).toBe("INVALID_INPUT");
    expect((await retry(id, "가".repeat(501))).code).toBe("INVALID_INPUT");
    expect((await svc("notification_outbox_admin_retry", [U.ADMIN, null, "x"])).code).toBe("INVALID_INPUT");
    expect((await retry("00000000-0000-4000-8000-0000000000ff")).code).toBe("INVALID_INPUT");
    expect((await status(id)).status).toBe("failed");
  });

  it("다시 보내기는 대기열 보호 규칙 안에서만 움직인다(내용 바꾸기·지우기·비우기는 그대로 막힘)", async () => {
    const id = await failedItem();
    expect((await run(db, null, null, "update public.notification_outbox set payload = '{}'::jsonb where id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "delete from public.notification_outbox where id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "truncate public.notification_outbox")).code).toBe("42501");
    expect((await run(db, "service_role", null, "update public.notification_outbox set status = 'pending' where id = $1", [id])).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------
// migration 멈춤과 운영 준비물 왕복
// ---------------------------------------------------------------------
async function dbUpTo(through: boolean): Promise<Db> {
  const d = await emptyDb();
  await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (name < MIG_NAME || (through && name === MIG_NAME)) await d.exec(readFileSync(f, "utf8"));
  }
  return d;
}
const SNAP = `
select 'fn' k, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v, md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
union all select 'trg', c.relname || '.' || t.tgname, md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not t.tgisinternal
union all select 'idx', c.relname, md5(pg_get_indexdef(c.oid)) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'i'
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public'
union all select 'fpriv', p.proname || ':' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
order by 1, 2, 3`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${r.k} ${r.v} ${r.x}`).join("\n");
const pre = async (d: Db) => {
  const r = (await d.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  return r[r.length - 1]!.rows[0]!;
};
const fails = async (d: Db, sql: string) => {
  try {
    await d.exec(sql);
    return null;
  } catch (e) {
    await d.exec("rollback").catch(() => undefined);
    return String((e as Error).message);
  }
};

describe("migration 멈춤 조건과 운영 준비물 왕복", () => {
  it("R5가 없는 DB에서는 migration이 멈추고 아무것도 안 바뀜", async () => {
    const d = await dbUpTo(false);
    await d.exec("drop function public.participation_admin_reopen_refund(uuid, uuid, integer, text)");
    const s0 = await snap(d);
    expect(await fails(d, `begin; ${MIG} commit;`)).toContain("관리자 목록 멈춤");
    expect(await snap(d)).toBe(s0);
    await d.close();
  });

  it("PRECHECK before → APPLY → after·applied_ok → 다시 APPLY 멈춤 → ROLLBACK → 목록 = 적용 전 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("멈춤");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await snap(d)).toBe(s0);
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("ROLLBACK 멈춤");
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });
});
