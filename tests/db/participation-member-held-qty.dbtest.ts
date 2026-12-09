/**
 * BE-MEMBER-HELD-QTY (20261209240000_participation_member_held_qty.sql)
 * 캠페인 하나의 내 잡은 수량. 신청 함수 1인 상한 셈과 같음, 회원 목록 200건 한도와 무관, 권한 service_role만, 운영 준비물 왕복.
 * 고정 UUID·주문 키는 시험용 가짜 값이다.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209240000_participation_member_held_qty.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-member-held-qty", n), "utf8");
const SIG = "public.participation_member_held_qty(uuid, uuid)";

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad85",
  A: "00000000-0000-4000-8000-0000000005a1",
  B: "00000000-0000-4000-8000-0000000005b1",
} as const;
let bookId = "";
let keySeq = 0;
const newKey = () => `hq-key-${String(++keySeq).padStart(13, "0")}`;

async function svcRaw(fn: string, params: unknown[]): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const held = async (u: string | null, c: string | null) => {
  const v = await svcRaw("participation_member_held_qty", [u, c]);
  return v === null ? null : Number(v);
};
async function newCampaign(limit = 5): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, per_user_limit, opens_at, closes_at,
       payment_deadline_at, review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100000, 1, $2, now() - interval '1 hour', now() + interval '10 days', now() + interval '9 days', 'approved', 'open')
     returning id`,
    [bookId, limit],
  );
  return String(r.rows[0]!.id);
}
type Res = { ok: boolean; code: string | null; detail: Record<string, unknown> | null; order: { id: string } | null };
const apply = async (u: string, c: string, q: number) => (await svcRaw("participation_apply", [u, c, q, newKey(), P.version])) as Res;
const ver = async (id: string) => Number((await run(db, null, null, "select version from public.orders where id = $1", [id])).rows[0]!.version);

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.A}', now()), ('${U.B}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.B}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('hq', 'HQ', 'published') returning id`);
  const b = await db.query(`insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'hq-print', '원더풀 책', 'print', 'published') returning id`, [p.rows[0]!.id]);
  bookId = String(b.rows[0]!.id);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("내 잡은 수량", () => {
  it("진행·취소 요청은 세고 취소는 빼며, 신청 함수의 1인 상한 셈(user_active_qty)과 같다", async () => {
    const c = await newCampaign(5);
    const o1 = (await apply(U.A, c, 2)).order!.id;
    const o2 = (await apply(U.A, c, 1)).order!.id;
    const o3 = (await apply(U.A, c, 1)).order!.id;
    await apply(U.B, c, 2);
    expect(await held(U.A, c)).toBe(4);
    // 회원 취소(미입금) → cancelled, 빠짐
    expect(((await svcRaw("participation_cancel", [U.A, o3, await ver(o3), "마음 바뀜"])) as Res).ok).toBe(true);
    expect(await held(U.A, c)).toBe(3);
    // 입금 확인 뒤 회원 취소 → cancellation_requested, 그대로 셈
    expect(((await svcRaw("participation_report_payment", [U.A, o2, await ver(o2), null])) as Res).ok).toBe(true);
    expect(((await svcRaw("participation_admin_verify_payment", [U.ADMIN, o2, await ver(o2), 18000, "대사"])) as Res).ok).toBe(true);
    expect(((await svcRaw("participation_cancel", [U.A, o2, await ver(o2), "취소 요청"])) as Res).ok).toBe(true);
    expect((await run(db, null, null, "select order_status from public.orders where id = $1", [o2])).rows[0]!.order_status).toBe("cancellation_requested");
    expect(await held(U.A, c)).toBe(3);
    // 신청 함수가 거절하며 알려 주는 수와 같다
    const r = await apply(U.A, c, 3);
    expect(r).toMatchObject({ ok: false, code: "INVALID_QUANTITY" });
    expect(r.detail).toMatchObject({ user_active_qty: await held(U.A, c), per_user_limit: 5 });
    expect(await held(U.B, c)).toBe(2);
    expect(o1).toBeTruthy();
  });
  it("완료·만료: 완료는 세고 만료는 뺀다(신청 규칙과 같은 상태 셋)", async () => {
    const c = await newCampaign(10);
    const a = (await apply(U.A, c, 2)).order!.id;
    const b = (await apply(U.A, c, 3)).order!.id;
    await exec(db, `update public.orders set order_status = 'completed', payment_status = 'verified', fulfillment_status = 'delivered' where id = '${a}'`);
    await exec(db, `update public.orders set order_status = 'expired' where id = '${b}'`);
    const st = (await run(db, null, null, "select order_status from public.orders where campaign_id = $1 order by quantity", [c])).rows.map((r) => r.order_status);
    expect(st).toEqual(["completed", "expired"]);
    expect(await held(U.A, c)).toBe(2);
  });
  it("다른 캠페인 주문이 200건 넘게 있어도 이 캠페인 수만 정확히(회원 목록 200건 한도와 무관)", async () => {
    const target = await newCampaign(5);
    const other = await newCampaign(1000);
    expect((await apply(U.B, target, 2)).ok).toBe(true);
    for (let i = 0; i < 205; i++) expect((await apply(U.B, other, 1)).ok, `other ${i}`).toBe(true);
    // 회원 목록은 200건까지라 최근 205건이 다른 캠페인으로 채워지고 이 캠페인 주문은 빠진다(옛 셈이 적게 세던 경우)
    const list = (await svcRaw("participation_member_orders", [U.B, null])) as { detail: { items: { campaign_id: string }[] } };
    expect(list.detail.items.some((x) => x.campaign_id === target)).toBe(false);
    expect(await held(U.B, target)).toBe(2);
    expect(await held(U.B, other)).toBe(205);
  }, 120_000);
  it("주문이 없으면 0, 인자가 null이면 null, 없는 캠페인은 0", async () => {
    const c = await newCampaign();
    expect(await held(U.A, c)).toBe(0);
    expect(await held(null, c)).toBeNull();
    expect(await held(U.A, null)).toBeNull();
    expect(await held(U.A, "00000000-0000-4000-8000-00000000dead")).toBe(0);
  });
  it("권한: service_role만, 회원·anon은 42501", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect((await run(db, null, null, `select has_function_privilege('${role}', '${SIG}', 'execute') x`)).rows[0]!.x).toBe(false);
      const r = await run(db, role, role === "authenticated" ? U.A : null, `select public.participation_member_held_qty('${U.A}', '${U.A}')`);
      expect(r.code, role).toBe("42501");
    }
    expect((await run(db, null, null, `select has_function_privilege('service_role', '${SIG}', 'execute') x`)).rows[0]!.x).toBe(true);
  });
});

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
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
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

describe("운영 준비물 왕복", () => {
  it("APPLY 가운데는 migration 바이트 그대로", () => {
    const a = ops("APPLY.sql");
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    expect(a.slice(a.indexOf("begin;\n") + "begin;\n".length, a.lastIndexOf("commit;\n"))).toBe(mig);
  });
  it("before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, fn_exists: false });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, sr_exec: true, client_exec: 0 });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("MEMBER-HELD-QTY 멈춤");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("MEMBER-HELD-QTY ROLLBACK 멈춤");
    await d.close();
  });
  it("운영 함수가 CRLF 판이어도 after, 다른 판이면 partial이고 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(true);
    const def = (await d.query(`select pg_get_functiondef('${SIG}'::regprocedure) s`)).rows[0]!.s as string;
    await d.exec(def.replace(/\n/g, "\r\n"));
    expect((await pre(d)).state).toBe("after");
    await d.exec(def.replace("'completed'", "'completed', 'expired'"));
    expect(await pre(d)).toMatchObject({ state: "partial", applied_ok: false });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("ROLLBACK 멈춤");
    await d.close();
  });
});
