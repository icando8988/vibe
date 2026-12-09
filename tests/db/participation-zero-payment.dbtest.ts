/**
 * BE-ZERO-PAYMENT-FIX (20261209190000_participation_zero_payment_fix.sql)
 * 받은 돈 0원인 금액 다름(mismatch) 주문 = 돈 없는 주문: 관리자 취소·취소 요청 승인·미달 전액 환불·기한 지남이 모두 환불 없이 닫는다.
 * 입금 확인은 1원 이상. 실거래 스위치는 그대로 꺼짐(DB 함수만 시험). 운영 준비물 왕복도 여기서 돌린다.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209190000_participation_zero_payment_fix.sql";
const MIG = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-zero-payment", n), "utf8");

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad71",
  A: "00000000-0000-4000-8000-0000000007a1",
  B: "00000000-0000-4000-8000-0000000007b1",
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
const newKey = () => `zp-key-${String(++keySeq).padStart(13, "0")}`;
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
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
const ver = async (id: string) => Number((await one("select version from public.orders where id = $1", [id])).version);
const orderRow = (id: string) =>
  one("select order_status, payment_status, refund_status, inventory_released_at is not null as released from public.orders where id = $1", [id]);
const refundCount = async (id: string) => Number((await one("select count(*) n from public.refunds where order_id = $1", [id])).n);

async function newCampaign(goal = 10): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100, $2, now() - interval '1 hour', now() + interval '10 days', 'approved', 'open') returning id`,
    [bookId, goal],
  );
  return String(r.rows[0]!.id);
}
const apply = async (u: string, c: string) => (await svc("participation_apply", [u, c, 1, newKey(), P.version])).order!.id;
const verify = async (id: string, krw: number | null) => svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), krw, "대사"]);
const adminCancel = async (id: string) => svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "관리자 취소"]);
/** 고치기 전 입금 확인(0원 허용)으로 생긴 기록을 소유자 SQL로 만든다: 0원 mismatch 기록 + 주문 입금 상태 mismatch */
async function zeroMismatch(id: string) {
  await exec(db, `insert into public.payment_records (order_id, expected_krw, received_krw, status, verified_by, verified_at)
    values ('${id}', 18000, 0, 'mismatch', '${U.ADMIN}', now());
    update public.orders set payment_status = 'mismatch' where id = '${id}';`);
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.A}', now()), ('${U.B}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.B}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('zp', 'ZP', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'zp-print', '책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("입금 확인 1원 이상", () => {
  it("0원·음수·NULL은 INVALID_AMOUNT, 기록·주문 안 바뀜. 1원은 금액 다름으로 기록", async () => {
    const id = await apply(U.A, await newCampaign());
    const v = await ver(id);
    for (const krw of [0, -1, null]) {
      expect((await verify(id, krw)).code, String(krw)).toBe("INVALID_AMOUNT");
    }
    expect((await verify(id, 0)).message).toContain("입금 내역 없음");
    expect(await ver(id)).toBe(v);
    expect(Number((await one("select count(*) n from public.payment_records where order_id = $1", [id])).n)).toBe(0);
    const r = await verify(id, 1);
    expect(r.ok).toBe(true);
    expect((await orderRow(id)).payment_status).toBe("mismatch");
  });
});

describe("받은 돈 0원 금액 다름 = 돈 없는 주문", () => {
  it("관리자 취소: 환불 없이 취소, 수량 되돌림, 감사 기록 refund_krw 0", async () => {
    const id = await apply(U.A, await newCampaign());
    await zeroMismatch(id);
    const r = await adminCancel(id);
    expect(r).toMatchObject({ ok: true, message: "취소했습니다." });
    expect(await orderRow(id)).toEqual({ order_status: "cancelled", payment_status: "mismatch", refund_status: "none", released: true });
    expect(await refundCount(id)).toBe(0);
    const audit = await one("select detail from public.audit_events where target_id = $1 and action = 'order.admin_cancel'", [id]);
    expect(audit.detail).toMatchObject({ refund_krw: 0 });
    // 닫힌 주문에 또 취소 → 그대로(replay), CONFLICT 아님
    expect(await adminCancel(id)).toMatchObject({ ok: true, replay: true });
    expect(await refundCount(id)).toBe(0);
  });

  it("회원 취소 요청 → 관리자 승인도 환불 없이 취소", async () => {
    const id = await apply(U.A, await newCampaign());
    await zeroMismatch(id);
    expect((await svc("participation_cancel", [U.A, id, await ver(id), null])).ok).toBe(true);
    expect((await orderRow(id)).order_status).toBe("cancellation_requested");
    expect((await adminCancel(id)).ok).toBe(true);
    expect(await orderRow(id)).toMatchObject({ order_status: "cancelled", refund_status: "none" });
    expect(await refundCount(id)).toBe(0);
  });

  it("미달 전액 환불: 0원 주문도 닫힌다(건너뛰지 않음), 입금 확인 주문만 환불 접수", async () => {
    const c = await newCampaign(5);
    const zero = await apply(U.A, c);
    await zeroMismatch(zero);
    const paid = await apply(U.B, c);
    expect((await verify(paid, 18000)).ok).toBe(true);
    await exec(db, `update public.campaigns set opens_at = now() - interval '3 days', closes_at = now() - interval '1 second' where id = '${c}'`);
    const r = await svc("participation_admin_close_shortfall", [U.ADMIN, c, "목표 미달"]);
    expect(r).toMatchObject({ ok: true, detail: { cancelled: 2, refunds_requested: 1 } }); // 0원 주문은 환불 건수에서 빠짐
    expect(await orderRow(zero)).toMatchObject({ order_status: "cancelled", refund_status: "none", released: true });
    expect(await refundCount(zero)).toBe(0);
    expect(await orderRow(paid)).toMatchObject({ order_status: "cancelled", refund_status: "requested" });
    expect(Number((await one("select count(*) n from public.orders where campaign_id = $1 and order_status = 'active'", [c])).n)).toBe(0);
  });

  it("기한 지남: 0원 주문은 닫히고, 일부라도 받은 주문은 지금처럼 남는다", async () => {
    const c = await newCampaign();
    const zero = await apply(U.A, c);
    await zeroMismatch(zero);
    const partial = await apply(U.B, c);
    expect((await verify(partial, 5000)).ok).toBe(true);
    await exec(db, `update public.orders set expires_at = now() - interval '1 second' where id in ('${zero}', '${partial}')`);
    const r = await svc("participation_expire_due", []);
    expect(Number((r as unknown as { expired: number }).expired)).toBeGreaterThanOrEqual(1);
    expect(await orderRow(zero)).toMatchObject({ order_status: "expired", refund_status: "none", released: true });
    expect(await orderRow(partial)).toMatchObject({ order_status: "active", payment_status: "mismatch" });
  });

  it("일부라도 받은 금액 다름 주문의 취소는 지금처럼 받은 돈 전액 환불", async () => {
    const id = await apply(U.A, await newCampaign());
    expect((await verify(id, 5000)).ok).toBe(true);
    expect(await adminCancel(id)).toMatchObject({ ok: true, message: "취소하고 전액 환불을 접수했습니다." });
    expect(await one("select amount_krw, status from public.refunds where order_id = $1", [id])).toEqual({ amount_krw: 5000, status: "requested" });
  });
});

describe("캠페인 목록 낮은 것 2가지(관리자 목록 검수 뒤)", () => {
  const card = async (c: string) =>
    ((await svc("participation_admin_list_campaigns", [U.ADMIN])).detail!.campaigns as Record<string, unknown>[]).find((x) => x.id === c)!;

  it("처리할 일은 주문 수: 입금했다고 알림 + 취소 요청에 함께 걸린 주문은 한 번(칩 숫자와 같음)", async () => {
    const c = await newCampaign();
    const id = await apply(U.A, c);
    expect((await svc("participation_report_payment", [U.A, id, await ver(id), null])).ok).toBe(true);
    expect((await svc("participation_cancel", [U.A, id, await ver(id), null])).ok).toBe(true);
    expect(await orderRow(id)).toMatchObject({ order_status: "cancellation_requested", payment_status: "reported" });
    const k = await card(c);
    expect(k.counts).toMatchObject({ payment_reported: 1, cancellation_requested: 1 });
    expect(k.todo).toBe(1);
    const chips = (await svc("participation_admin_search_orders", [U.ADMIN, c, "all", null, null, 50, 0])).detail!.filter_counts as Record<string, number>;
    expect(k.todo).toBe(chips.todo);
    expect(k.problem).toBe(chips.problem);
  });

  it("미달 후보는 목표 기준(verified)이 있을 때만: 기준 없으면 false, 실제 미달 환불도 POLICY_PENDING", async () => {
    const c = await newCampaign(5);
    await apply(U.A, c);
    await exec(db, `update public.campaigns set opens_at = now() - interval '3 days', closes_at = now() - interval '1 second' where id = '${c}'`);
    expect(await card(c)).toMatchObject({ recruitment_ended: true, shortfall_candidate: true });
    await exec(db, `update public.campaigns set goal_basis = null where id = '${c}'`);
    expect(await card(c)).toMatchObject({ recruitment_ended: true, shortfall_candidate: false, goal_basis: null });
    expect((await svc("participation_admin_close_shortfall", [U.ADMIN, c, "미달"])).code).toBe("POLICY_PENDING");
  });
});

// ---------------------------------------------------------------------
async function dbUpTo(through: boolean): Promise<Db> {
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
  it("네 함수 중 하나라도 운영 본문과 다르면 멈추고 아무것도 안 바뀜", async () => {
    const d = await dbUpTo(false);
    await d.exec(`create or replace function public.participation_expire_due() returns jsonb language plpgsql security definer set search_path = ''
      as $$ begin return jsonb_build_object('ok', true, 'expired', 0); end; $$`);
    const s0 = await snap(d);
    expect(await fails(d, `begin; ${MIG} commit;`)).toContain("ZERO-FIX 멈춤");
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

  it("PRECHECK 정보 칸: 0원 금액 다름 진행 중 주문·0원 기록 수", async () => {
    const id = await apply(U.A, await newCampaign());
    await zeroMismatch(id);
    const p = await pre(db);
    expect(Number(p.zero_mismatch_open)).toBeGreaterThanOrEqual(1);
    expect(Number(p.zero_records)).toBeGreaterThanOrEqual(1);
  });
});
