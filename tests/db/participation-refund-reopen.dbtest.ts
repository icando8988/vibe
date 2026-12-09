/**
 * F04 R5 반려 환불 다시 접수(마)·환불 끝난 주문에 늦게 온 돈(바) (20261209170000_participation_refund_reopen_late_money.sql)
 * DEC-002·003 9·10항(가안). 실거래 스위치는 그대로 꺼짐(DB 함수만 시험).
 * 운영 적용 준비물(supabase/operations/participation-refund-reopen/)의 PRECHECK·APPLY·ROLLBACK 왕복도 여기서 실제로 돌린다.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209170000_participation_refund_reopen_late_money.sql";
const MIG = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-refund-reopen", n), "utf8");

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad51",
  HALF: "00000000-0000-4000-8000-00000000ad52",
  A: "00000000-0000-4000-8000-0000000005a1",
} as const;

interface Res {
  ok: boolean;
  code: string | null;
  message: string;
  detail: Record<string, unknown> | null;
  order: { id: string; version: number } | null;
}

let keySeq = 0;
const newKey = () => `r5-key-${String(++keySeq).padStart(13, "0")}`;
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
const orderRow = (id: string) => one("select order_status, payment_status, refund_status from public.orders where id = $1", [id]);
const refunds = async (id: string) =>
  (await run(db, null, null, "select amount_krw, status from public.refunds where order_id = $1 order by created_at, id", [id])).rows;
const sums = (id: string) =>
  one(
    `select (select coalesce(sum(received_krw), 0) from public.payment_records where order_id = $1 and status in ('verified', 'mismatch'))::int received,
            (select coalesce(sum(amount_krw), 0) from public.refunds where order_id = $1 and status = 'completed')::int refunded`,
    [id],
  );

const reopen = async (id: string, reason: string | null = "지급 계좌 확인됨", actor: string = U.ADMIN, v?: number) =>
  svc("participation_admin_reopen_refund", [actor, id, v ?? (await ver(id)), reason]);
const late = async (id: string, krw: number | null, reason: string | null = "환불 뒤 입금 확인", ref: string | null = "대사-늦음",
  actor: string = U.ADMIN, v?: number) =>
  svc("participation_admin_record_late_payment", [actor, id, v ?? (await ver(id)), krw, ref, reason]);
const step = async (id: string, s: string, payout: string | null = null, note: string | null = null) =>
  svc("participation_admin_refund_step", [U.ADMIN, id, await ver(id), s, payout, note]);
const complete = async (id: string, payout = "지급-1") => {
  await step(id, "start");
  return step(id, "complete", payout);
};

async function newCampaign(): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100, 10, now() - interval '1 hour', now() + interval '10 days', 'approved', 'open') returning id`,
    [bookId],
  );
  return String(r.rows[0]!.id);
}
/** 18,000원 입금 확인 뒤 관리자 취소 → 환불 18,000원 접수(requested)된 주문 */
async function paidCancelled(): Promise<string> {
  const c = await newCampaign();
  const a = await svc("participation_apply", [U.A, c, 1, newKey(), P.version]);
  const id = a.order!.id;
  expect((await svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), 18000, "대사-1"])).ok).toBe(true);
  expect((await svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "관리자 취소"])).ok).toBe(true);
  return id;
}
async function rejected(): Promise<string> {
  const id = await paidCancelled();
  expect((await step(id, "reject", null, "지급 계좌 없음")).ok).toBe(true);
  return id;
}
async function refunded(): Promise<string> {
  const id = await paidCancelled();
  expect((await complete(id)).ok).toBe(true);
  return id;
}
const outboxKinds = async (id: string) =>
  (await run(db, null, null, "select kind from public.notification_outbox where order_id = $1 order by seq", [id])).rows.map((r) => r.kind);

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.HALF}', now()), ('${U.A}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.HALF}', '${U.A}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin'), ('${U.HALF}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('r5', 'R5', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'r5-print', '책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("권한", () => {
  const API = [
    "public.participation_admin_reopen_refund(uuid, uuid, integer, text)",
    "public.participation_admin_record_late_payment(uuid, uuid, integer, bigint, text, text)",
  ];
  it("새 함수는 service_role만 실행, 트리거 함수는 아무도 직접 못 부름", async () => {
    for (const fn of API) {
      for (const [role, want] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
        expect((await one("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn])).v, `${role} ${fn}`).toBe(want);
      }
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await one("select has_function_privilege($1, 'public.refunds_amount_guard()', 'EXECUTE') v", [role])).v, role).toBe(false);
    }
  });
  it("service_role은 환불·입금·주문 표에 직접 쓰지 못한다(F04 권한 그대로)", async () => {
    const id = await rejected();
    expect((await run(db, "service_role", null, "insert into public.refunds (order_id, amount_krw) values ($1, 1)", [id])).code).toBe("42501");
    expect((await run(db, "service_role", null, "update public.orders set refund_status = 'requested' where id = $1", [id])).code).toBe("42501");
    expect((await run(db, "service_role", null,
      "insert into public.payment_records (order_id, expected_krw, received_krw, status) values ($1, 1, 1, 'mismatch')", [id])).code).toBe("42501");
  });
});

describe("마: 반려 취소(반려 기록은 두고 새 환불 접수)", () => {
  it("반려 → 반려 취소 → 새 환불 18,000원 접수, 반려 기록 그대로, 감사·알림 기록, 완료하면 돌려준 돈 = 받은 돈", async () => {
    const id = await rejected();
    const r = await reopen(id);
    expect(r).toMatchObject({ ok: true, code: null, detail: { amount_krw: 18000 } });
    expect((await orderRow(id)).refund_status).toBe("requested");
    expect(await refunds(id)).toEqual([{ amount_krw: 18000, status: "rejected" }, { amount_krw: 18000, status: "requested" }]);
    const audit = await one("select reason, detail from public.audit_events where target_id = $1 and action = 'refund.reopen'", [id]);
    expect(audit.reason).toBe("지급 계좌 확인됨");
    expect(audit.detail).toMatchObject({ amount_krw: 18000, received_total_krw: 18000, refunded_krw: 0 });
    expect((await outboxKinds(id)).filter((k) => k === "member.refund_requested")).toHaveLength(2);
    expect((await complete(id)).ok).toBe(true);
    expect(await orderRow(id)).toEqual({ order_status: "cancelled", payment_status: "verified", refund_status: "completed" });
    expect(await sums(id)).toEqual({ received: 18000, refunded: 18000 });
    // 다 돌려준 뒤에는 다시 접수 못 함(두 번 환불 막기)
    expect((await reopen(id)).code).toBe("CONFLICT");
    expect(await refunds(id)).toHaveLength(2);
  });

  it("거절: 관리자 아님·사유 없음·옛 version·반려 없음·진행 중 환불·이미 다시 접수함 → 아무것도 안 바뀜", async () => {
    const id = await rejected();
    const v = await ver(id);
    expect((await reopen(id, "사유", U.HALF)).code).toBe("FORBIDDEN");
    expect((await reopen(id, null)).code).toBe("INVALID_INPUT");
    expect((await reopen(id, "   ")).code).toBe("INVALID_INPUT");
    expect((await reopen(id, "x".repeat(1001))).code).toBe("INVALID_INPUT");
    expect((await reopen(id, "사유", U.ADMIN, v - 1)).code).toBe("CONFLICT");
    expect(await ver(id)).toBe(v);
    expect(await refunds(id)).toHaveLength(1);
    expect((await reopen(id)).ok).toBe(true);
    expect((await reopen(id)).code).toBe("INVALID_TRANSITION"); // 이미 접수(requested)
    await step(id, "start");
    expect((await reopen(id)).code).toBe("INVALID_TRANSITION"); // 처리 중
    const done = await refunded(); // 반려 없이 완료된 주문
    expect((await reopen(done)).code).toBe("INVALID_TRANSITION");
    const open = await paidCancelled(); // 환불 접수 중
    expect((await reopen(open)).code).toBe("INVALID_TRANSITION");
  });

  it("돌려줄 돈이 남지 않았으면 CONFLICT(소유자가 완료 환불을 따로 넣은 경우의 방어)", async () => {
    const id = await rejected();
    await exec(db, `alter table public.refunds disable trigger refunds_amount_guard;
      insert into public.refunds (order_id, amount_krw, status, payout_ref, processed_by, processed_at)
        values ('${id}', 18000, 'completed', '지급-따로', '${U.ADMIN}', now());
      alter table public.refunds enable trigger refunds_amount_guard;`);
    expect((await reopen(id)).code).toBe("CONFLICT");
    expect((await orderRow(id)).refund_status).toBe("rejected");
  });
});

describe("바: 환불 끝난 주문에 늦게 온 돈", () => {
  it("환불 완료 뒤 5,000원 → mismatch 입금 기록, 그 돈만큼 새 환불 접수, 입금 상태 verified 그대로, 완료하면 합계 23,000 = 23,000", async () => {
    const id = await refunded();
    const r = await late(id, 5000);
    expect(r).toMatchObject({ ok: true, detail: { amount_krw: 5000 } });
    expect(await orderRow(id)).toEqual({ order_status: "cancelled", payment_status: "verified", refund_status: "requested" });
    expect(await one("select received_krw, status, reconciliation_ref from public.payment_records where order_id = $1 order by created_at desc, id desc limit 1", [id]))
      .toEqual({ received_krw: 5000, status: "mismatch", reconciliation_ref: "대사-늦음" });
    expect(await refunds(id)).toEqual([{ amount_krw: 18000, status: "completed" }, { amount_krw: 5000, status: "requested" }]);
    const audit = await one("select reason, detail from public.audit_events where target_id = $1 and action = 'payment.late_after_refund'", [id]);
    expect(audit.reason).toBe("환불 뒤 입금 확인");
    expect(audit.detail).toMatchObject({ received_krw: 5000, previous_refund_status: "completed", received_total_krw: 23000 });
    expect((await complete(id, "지급-2")).ok).toBe(true);
    expect(await sums(id)).toEqual({ received: 23000, refunded: 23000 });
    // 또 늦게 온 돈도 같은 방식으로(완료 환불 여러 개 가능)
    expect((await late(id, 1000)).ok).toBe(true);
    expect((await complete(id, "지급-3")).ok).toBe(true);
    expect(await sums(id)).toEqual({ received: 24000, refunded: 24000 });
    expect((await outboxKinds(id)).filter((k) => k === "member.refund_requested")).toHaveLength(3);
  });

  it("환불 반려 뒤 늦은 돈 → 늦은 돈만 환불, 늦은 돈 환불이 끝난 뒤에도 반려분 18,000원은 다시 접수 가능, 합계 넘침 없음", async () => {
    const id = await rejected();
    expect((await late(id, 5000)).ok).toBe(true);
    expect(await refunds(id)).toEqual([{ amount_krw: 18000, status: "rejected" }, { amount_krw: 5000, status: "requested" }]);
    expect((await complete(id)).ok).toBe(true);
    const r = await reopen(id);
    expect(r).toMatchObject({ ok: true, detail: { amount_krw: 18000 } });
    expect((await complete(id, "지급-2")).ok).toBe(true);
    expect(await sums(id)).toEqual({ received: 23000, refunded: 23000 });
    expect((await reopen(id)).code).toBe("CONFLICT");
  });

  it("거절: 열린 주문·환불 없는 닫힌 주문·진행 중 환불·금액·사유·참조·옛 version·관리자 아님 → 입금 기록 안 늘어남", async () => {
    const c = await newCampaign();
    const openOrder = (await svc("participation_apply", [U.A, c, 1, newKey(), P.version])).order!.id;
    expect((await late(openOrder, 1000)).code).toBe("INVALID_TRANSITION");
    const cancelledNoRefund = (await svc("participation_apply", [U.A, c, 1, newKey(), P.version])).order!.id;
    await svc("participation_cancel", [U.A, cancelledNoRefund, await ver(cancelledNoRefund), null]);
    expect((await orderRow(cancelledNoRefund)).order_status).toBe("cancelled");
    expect((await late(cancelledNoRefund, 1000)).code).toBe("INVALID_TRANSITION"); // 환불 없음 → 입금 확인으로
    const requested = await paidCancelled();
    expect((await late(requested, 1000)).code).toBe("INVALID_TRANSITION");
    await step(requested, "start");
    expect((await late(requested, 1000)).code).toBe("INVALID_TRANSITION");

    const id = await refunded();
    const before = Number((await one("select count(*) n from public.payment_records where order_id = $1", [id])).n);
    for (const krw of [0, -1, null, 100000001]) expect((await late(id, krw)).code, String(krw)).toBe("INVALID_AMOUNT");
    expect((await late(id, 1000, null)).code).toBe("INVALID_INPUT");
    expect((await late(id, 1000, " ")).code).toBe("INVALID_INPUT");
    expect((await late(id, 1000, "사유", "r".repeat(101))).code).toBe("INVALID_INPUT");
    expect((await late(id, 1000, "사유", null, U.ADMIN, (await ver(id)) - 1)).code).toBe("CONFLICT");
    expect((await late(id, 1000, "사유", null, U.HALF)).code).toBe("FORBIDDEN");
    expect(Number((await one("select count(*) n from public.payment_records where order_id = $1", [id])).n)).toBe(before);
    expect((await orderRow(id)).refund_status).toBe("completed");
  });

  it("만료 주문(늦은 돈 mismatch → 환불 완료)에도 늦은 돈을 또 기록할 수 있다", async () => {
    const c = await newCampaign();
    const id = (await svc("participation_apply", [U.A, c, 1, newKey(), P.version])).order!.id;
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [id]);
    await svc("participation_expire_due", []);
    await svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), 18000, "대사-만료"]);
    await svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "늦은 돈 환불"]);
    expect((await complete(id)).ok).toBe(true);
    expect((await late(id, 2000)).ok).toBe(true);
    expect(await orderRow(id)).toEqual({ order_status: "expired", payment_status: "mismatch", refund_status: "requested" });
  });
});

describe("DB 불변 조건(소유자 SQL 우회 포함)", () => {
  it("환불 넣기: 합계가 받은 돈을 넘으면·requested가 아니면·금액 NULL이면 막힘", async () => {
    const id = await refunded();
    const ins = (cols: string, vals: string) => run(db, null, null, `insert into public.refunds (order_id${cols}) values ($1${vals})`, [id]);
    expect((await ins(", amount_krw", ", 1")).code).toBe("23514"); // 18,000 다 돌려줌 → 1원도 넘침
    expect((await ins(", amount_krw, status", ", 1, 'completed'")).code).toBe("23514");
    expect((await ins(", amount_krw, status", ", 1, 'processing'")).code).toBe("23514");
    expect((await ins(", amount_krw, status", ", 1, null")).ok).toBe(false);
    expect((await ins(", amount_krw", ", null")).ok).toBe(false);
    // 받은 돈이 남아 있어도 requested가 아닌 상태로 바로 넣기는 막힘(완료·처리 중 건너뛰기)
    await exec(db, `insert into public.payment_records (order_id, expected_krw, received_krw, status, verified_by, verified_at)
      values ('${id}', 18000, 10000, 'mismatch', '${U.ADMIN}', now())`);
    expect((await ins(", amount_krw, status", ", 1, 'completed'")).code).toBe("23514");
    expect((await ins(", amount_krw, status", ", 1, 'processing'")).code).toBe("23514");
    expect((await ins(", amount_krw, status", ", 1, 'rejected'")).code).toBe("23514");
  });

  it("진행 중 환불은 주문당 하나(색인), 완료 환불은 여러 개 가능", async () => {
    const id = await refunded();
    await exec(db, `insert into public.payment_records (order_id, expected_krw, received_krw, status, verified_by, verified_at)
      values ('${id}', 18000, 10000, 'mismatch', '${U.ADMIN}', now())`);
    await exec(db, `insert into public.refunds (order_id, amount_krw) values ('${id}', 3000)`);
    expect((await run(db, null, null, "insert into public.refunds (order_id, amount_krw) values ($1, 3000)", [id])).code).toBe("23505");
    expect(Number((await one("select count(*) n from public.refunds where order_id = $1 and status = 'completed'", [id])).n)).toBe(1);
  });

  it("주문 환불 상태: 끝난 상태에서는 접수 환불 기록이 있을 때 requested로만, NULL·다른 값은 막힘", async () => {
    const id = await refunded();
    const upd = (s: string) => run(db, null, null, `update public.orders set refund_status = ${s} where id = $1`, [id]);
    expect((await upd("'requested'")).code).toBe("23514"); // 접수 환불 기록 없음
    expect((await upd("'processing'")).code).toBe("23514");
    expect((await upd("'none'")).code).toBe("23514");
    expect((await upd("'rejected'")).code).toBe("23514");
    expect((await upd("null")).ok).toBe(false);
    const rj = await rejected();
    expect((await run(db, null, null, "update public.orders set refund_status = 'completed' where id = $1", [rj])).code).toBe("23514");
    // 다른 끝 상태 규칙은 그대로: 취소 주문 되살리기·입금 verified 바꾸기
    expect((await run(db, null, null, "update public.orders set order_status = 'active' where id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "update public.orders set payment_status = 'mismatch' where id = $1", [id])).code).toBe("23514");
  });

  it("지우기·비우기는 그대로 막힘(환불·입금·주문)", async () => {
    const id = await refunded();
    expect((await run(db, null, null, "delete from public.refunds where order_id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "delete from public.payment_records where order_id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "truncate public.refunds")).code).toBe("42501");
    expect((await run(db, null, null, "truncate public.payment_records")).code).toBe("42501");
    expect((await run(db, null, null, "truncate public.orders cascade")).code).toBe("42501");
  });

  it("orders_guard_update는 환불 규칙 한 곳만 바뀌었다(옛 본문 + 그 한 곳 = 새 본문)", async () => {
    const oldBody = (readFileSync(join(ROOT, "supabase", "migrations", "20261116000000_initial_foundation.sql"), "utf8")
      .split("create or replace function public.orders_guard_update()")[1] ?? "").split("$$")[1]!;
    const newBody = String((await one("select prosrc from pg_proc where proname = 'orders_guard_update'")).prosrc);
    const oldLine = "  if old.refund_status in ('completed', 'rejected') and new.refund_status <> old.refund_status then\n";
    expect(oldBody.split(oldLine)).toHaveLength(2);
    const [head, tail] = oldBody.split(oldLine) as [string, string];
    expect(newBody.startsWith(head)).toBe(true);
    expect(newBody.endsWith(tail)).toBe(true);
    expect(newBody.slice(head.length, newBody.length - tail.length)).toContain("exists (select 1 from public.refunds r where r.order_id = new.id and r.status = 'requested')");
  });
});

/** 이 migration 앞까지(through=false, 운영 판) 또는 이 migration까지(through=true) 올린 DB. 뒤에 쌓인 migration은 넣지 않는다 */
async function prodLikeDb(through = false): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const d = (await PGlite.create()) as unknown as Db;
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
  it("orders_guard_update 본문이 운영과 다르면 migration이 멈추고 아무것도 안 바뀜", async () => {
    const d = await prodLikeDb();
    await d.exec(`create or replace function public.orders_guard_update() returns trigger language plpgsql set search_path = '' as $$ begin new.version := old.version + 1; return new; end; $$`);
    const s0 = await snap(d);
    const e = await fails(d, `begin; ${MIG} commit;`);
    expect(e).toContain("R5 멈춤");
    expect(await snap(d)).toBe(s0);
    await d.close();
  });

  it("PRECHECK before·ok → APPLY → after·applied_ok → 다시 APPLY 멈춤 → ROLLBACK → DB 목록 = 적용 전 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await prodLikeDb();
    const p0 = await pre(d);
    expect(p0).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true });
    const ref = await prodLikeDb(true);
    expect(await snap(d)).toBe(await snap(ref)); // APPLY 결과 = migration 그대로 올린 DB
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

  it("완료 환불이 둘 이상인 주문이 있으면 ROLLBACK 멈춤(옛 색인을 만들 수 없음), 아무것도 안 바뀜", async () => {
    const id = await refunded();
    expect((await late(id, 1000)).ok).toBe(true); // 이 db(freshDb)에는 migration이 이미 있음
    expect((await complete(id, "지급-2")).ok).toBe(true);
    const s1 = await snap(db);
    const e = await fails(db, ops("ROLLBACK.sql"));
    expect(e).toContain("ROLLBACK 멈춤");
    expect(await snap(db)).toBe(s1);
  });
});
