/**
 * BE-ADMIN-LIST-COLUMNS (20261209230000_participation_admin_list_columns.sql)
 * 관리자 캠페인 목록 payment_account_id, 신청 검색 줄 refund_account_submitted. 계좌 값 없음, 권한 그대로, 운영 준비물 왕복.
 * 봉투·계좌 번호는 시험용 가짜 값이다.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209230000_participation_admin_list_columns.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-admin-list-columns", n), "utf8");

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad84",
  A: "00000000-0000-4000-8000-0000000004a1",
} as const;
interface Res {
  ok: boolean;
  code: string | null;
  detail: Record<string, unknown> | null;
  order: { id: string; version: number } | null;
}
type Row = Record<string, unknown>;
let keySeq = 0;
const newKey = () => `lc-key-${String(++keySeq).padStart(13, "0")}`;
let bookId = "";
const ENV = { kv: 1, av: 1, ct: "QUFBQUFBQUFBQUFBQUFBQUFBQUE=", nonce: "MTIzNDU2Nzg5MDEy", tag: "MTIzNDU2Nzg5MDEyMzQ1Ng==" };
const FAKE_ACCOUNT = "110-555-000001";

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
async function newCampaign(): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, per_user_limit, opens_at, closes_at,
       payment_deadline_at, review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100, 1, 5, now() - interval '1 hour', now() + interval '10 days', now() + interval '9 days', 'approved', 'open')
     returning id`,
    [bookId],
  );
  return String(r.rows[0]!.id);
}
const apply = async (c: string) => (await svc("participation_apply", [U.A, c, 1, newKey(), P.version])).order!.id;
async function refunded(c: string): Promise<string> {
  const id = await apply(c);
  expect((await svc("participation_report_payment", [U.A, id, await ver(id), null])).ok).toBe(true);
  expect((await svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), 18000, "대사"])).ok).toBe(true);
  expect((await svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "관리자 취소"])).ok).toBe(true);
  return id;
}
const setAcc = (id: string) => svc("participation_member_set_refund_account", [U.A, id, ENV.kv, ENV.av, ENV.ct, ENV.nonce, ENV.tag]);
const step = async (id: string, s: string, payout: string | null = null, note: string | null = null) =>
  svc("participation_admin_refund_step", [U.ADMIN, id, await ver(id), s, payout, note]);
const campaigns = async () => (await svc("participation_admin_list_campaigns", [U.ADMIN])).detail!.campaigns as Row[];
const rows = async (c: string) => (await svc("participation_admin_search_orders", [U.ADMIN, c, "all", null, null, 200, 0])).detail!.items as Row[];
const flag = async (c: string, id: string) => (await rows(c)).find((r) => r.id === id)!.refund_account_submitted;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.A}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id = '${U.A}';
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('lc', 'LC', 'published') returning id`);
  const b = await db.query(`insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'lc-print', '원더풀 책', 'print', 'published') returning id`, [p.rows[0]!.id]);
  bookId = String(b.rows[0]!.id);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("캠페인 목록 payment_account_id", () => {
  it("비면 null(사이트 기본), 정하면 그 계좌 줄 번호만(계좌 번호·이름 없음)", async () => {
    const c1 = await newCampaign();
    const c2 = await newCampaign();
    const acc = String((await db.query(`insert into public.participation_bank_accounts (bank_name, account_number, holder_name) values ('시험은행', $1, '시험') returning id`, [FAKE_ACCOUNT])).rows[0]!.id);
    await exec(db, `update public.campaigns set payment_account_id = '${acc}' where id = '${c2}'`);
    const list = await campaigns();
    expect(list.find((x) => x.id === c1)).toHaveProperty("payment_account_id", null);
    expect(list.find((x) => x.id === c2)).toHaveProperty("payment_account_id", acc);
    expect(JSON.stringify(list)).not.toContain(FAKE_ACCOUNT);
    expect(JSON.stringify(list)).not.toContain("시험은행");
  });
});

describe("신청 검색 refund_account_submitted", () => {
  it("환불 접수·진행 중이고 회원이 계좌를 적었을 때만 true, 반려·완료·환불 없음은 false, 계좌 값 없음", async () => {
    const c = await newCampaign();
    const plain = await apply(c);
    const noAcc = await refunded(c);
    const withAcc = await refunded(c);
    const rejected = await refunded(c);
    const done = await refunded(c);
    for (const id of [withAcc, rejected, done]) expect((await setAcc(id)).ok, id).toBe(true);
    expect(await flag(c, plain)).toBe(false);
    expect(await flag(c, noAcc)).toBe(false);
    expect(await flag(c, withAcc)).toBe(true);
    // 진행(processing)에서도 true
    expect((await step(withAcc, "start")).ok).toBe(true);
    expect(await flag(c, withAcc)).toBe(true);
    // 반려: 계좌는 남지만(다시 접수 대비) 접수·진행이 아니라 false
    expect((await step(rejected, "start")).ok).toBe(true);
    expect((await step(rejected, "reject", null, "중복 접수")).ok).toBe(true);
    expect((await one("select count(*)::int n from public.participation_refund_accounts where order_id = $1", [rejected])).n).toBe(1);
    expect(await flag(c, rejected)).toBe(false);
    // 완료: 트리거가 계좌를 지우고 false
    expect((await step(done, "start")).ok).toBe(true);
    expect((await step(done, "complete", "PAYOUT-1")).ok).toBe(true);
    expect(await flag(c, done)).toBe(false);
    // 모든 줄에 칸이 있고 boolean, 봉투 값은 어디에도 없음
    const all = await rows(c);
    expect(all.every((r) => typeof r.refund_account_submitted === "boolean")).toBe(true);
    const text = JSON.stringify(all);
    for (const v of [ENV.ct, ENV.nonce, ENV.tag]) expect(text).not.toContain(v);
  });
  it("거르기 칩·전체 수·쪽 나누기는 그대로(줄에 칸만 더함)", async () => {
    const c = await newCampaign();
    await apply(c);
    await apply(c);
    const r = await svc("participation_admin_search_orders", [U.ADMIN, c, "all", null, null, 1, 0]);
    expect(r.detail).toMatchObject({ total: 2, limit: 1, offset: 0, has_more: true, filter: "all" });
    expect((r.detail!.items as Row[])).toHaveLength(1);
  });
});

describe("권한 그대로", () => {
  it("service_role만 실행, 회원·anon은 42501, 관리자 아니면 FORBIDDEN", async () => {
    for (const fn of ["participation_admin_list_campaigns(uuid)", "participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)"]) {
      for (const role of ["anon", "authenticated"]) {
        expect((await one(`select has_function_privilege('${role}', 'public.${fn}', 'execute') x`)).x, `${role} ${fn}`).toBe(false);
      }
      expect((await one(`select has_function_privilege('service_role', 'public.${fn}', 'execute') x`)).x).toBe(true);
    }
    expect((await run(db, "authenticated", U.A, `select public.participation_admin_list_campaigns('${U.A}')`)).code).toBe("42501");
    expect((await svc("participation_admin_list_campaigns", [U.A])).code).toBe("FORBIDDEN");
    expect((await svc("participation_admin_search_orders", [U.A, null, "all", null, null, 10, 0])).code).toBe("FORBIDDEN");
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
  it("PRECHECK before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, r3_ready: true, sr_exec: 2, client_exec: 0 });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, sr_exec: 2, client_exec: 0 });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("ADMIN-LIST-COLUMNS 멈춤");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("ADMIN-LIST-COLUMNS ROLLBACK 멈춤");
    await d.close();
  });
  it("운영 함수가 CRLF 판이어도 통과, 다른 판이면 멈추고 그대로", async () => {
    const d = await dbUpTo(false);
    const sig = "public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)";
    const def = (await d.query(`select pg_get_functiondef('${sig}'::regprocedure) s`)).rows[0]!.s as string;
    await d.exec(def.replace(/\n/g, "\r\n"));
    expect((await pre(d)).ok_to_apply).toBe(true);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    await d.close();
    const e = await dbUpTo(false);
    const def2 = (await e.query(`select pg_get_functiondef('${sig}'::regprocedure) s`)).rows[0]!.s as string;
    await e.exec(def2.replace("p_limit > 200", "p_limit > 201"));
    expect(await pre(e)).toMatchObject({ state: "partial", ok_to_apply: false });
    const before = await snap(e);
    expect(await fails(e, ops("APPLY.sql"))).toContain("예상한 판이 아닙니다");
    expect(await snap(e)).toBe(before);
    await e.close();
  });
  it("R3 없이(R2까지만)는 APPLY 멈춤", async () => {
    const d = await emptyDb();
    await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
    for (const f of migrationFiles()) if (basename(f) < "20261209210000") await d.exec(readFileSync(f, "utf8"));
    expect((await pre(d)).r3_ready).toBe(false);
    expect(await fails(d, ops("APPLY.sql"))).toContain("R2·R3 migration이 먼저");
    await d.close();
  });
});
