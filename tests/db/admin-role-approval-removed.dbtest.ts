/**
 * 관리자 권한 승인 함수 제거 확인(주인님 12-03 결정, 20261203020000).
 * 모든 migration을 적용한 DB에 두 함수가 남아 있지 않고, 표와 감사 기록 구조는 그대로인지 본다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, type Db } from "./harness.mjs";

let db: Db;
beforeAll(async () => {
  db = await freshDb();
});
afterAll(async () => {
  await db?.close?.();
});

describe("관리자 권한 승인 함수 제거", () => {
  it("admin_list_role_requests, admin_decide_role_request가 없다", async () => {
    const res = await db.query(

      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('admin_list_role_requests', 'admin_decide_role_request')`,
    );
    expect(res.rows).toEqual([]);
  });

  it("관리자 판정과 감사 기록 구조는 그대로다", async () => {
    const fn = await db.query(

      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where (n.nspname, p.proname) in (('public','distribution_assert_admin_actor'), ('private','is_distribution_admin'))
        order by 1`,
    );
    expect(fn.rows.map((r) => (r as { proname: string }).proname)).toEqual(["distribution_assert_admin_actor", "is_distribution_admin"]);
    const audit = await db.query(`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'audit_events'`);
    expect((audit.rows[0] as { n: number } | undefined)?.n).toBe(1);
  });
});
