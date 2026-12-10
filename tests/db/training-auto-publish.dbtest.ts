/**
 * 20261211120000_training_auto_publish.sql — 저장 즉시 홈 공개(12-11 주인님 결정 "바로 홈페이지에 공개해").
 * 1 입력·고치기·지우기·시작일 저장 → 승인 없이 training_public_snapshot(anon) 값이 바로 바뀜, 공개 7개 필드 모양 그대로
 * 2 공개 값에 사유·입력자·Strava 없음 · 3 고칠 때 사유 없어도 됨 · 4 공개본은 늘 하나, 대기본 0
 * 5 적용 때 한 번: 기록은 있고 공개본이 없으면 공개, 공개본이 있으면 그대로 · 6 권한 그대로(비관리자 거절, anon 저장 불가)
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG = "20261211120000_training_auto_publish.sql";
const A = "00000000-0000-4000-8000-0000000071a1"; // 승인 관리자
const B = "00000000-0000-4000-8000-0000000071b1"; // 다른 승인 관리자
const M = "00000000-0000-4000-8000-0000000071c1"; // 회원
const USERS = `insert into auth.users (id, email_confirmed_at) values ('${A}', now()), ('${B}', now()), ('${M}', now());
  update public.profiles set approval_status = 'approved' where id in ('${A}', '${B}');
  update public.profiles set approval_status = 'active' where id = '${M}';
  insert into public.role_assignments (user_id, role) values ('${A}', 'admin'), ('${B}', 'admin');`;

type J = Record<string, unknown>;
let db: Db;

/** 관리자로 한 번 부르고 커밋(run()은 늘 되돌리므로 저장 뒤 읽기에는 못 쓴다) */
async function asUser(d: Db, sub: string, sql: string, params: unknown[] = []): Promise<J> {
  await d.exec("begin");
  try {
    await d.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]);
    await d.exec("set local role authenticated");
    const r = await d.query(`select ${sql} r`, params);
    await d.exec("commit");
    return (r.rows[0] as J).r as J;
  } catch (e) {
    await d.exec("rollback");
    throw e;
  }
}
const pub = async (d: Db = db) => (await run(d, "anon", null, "select public.training_public_snapshot() s")).rows[0]?.s as J | null;
const kst = async (offset: number, d: Db = db) =>
  String(((await run(d, null, null, "select to_char((now() at time zone 'Asia/Seoul')::date - $1::int, 'YYYY-MM-DD') d", [offset])).rows[0] as J).d);
const seqOf = async (date: string, d: Db = db) =>
  ((await run(d, null, null, "select seq from private.training_current_entries() where kst_date = $1::date", [date])).rows[0] as J | undefined)?.seq ?? null;
const set = async (date: string, km: number | null, who = A, reason: string | null = null, d: Db = db) =>
  asUser(d, who, "public.training_admin_set_entry($1::date, $2, $3, $4, $5)", [date, km === null ? "rest" : "distance", km === null ? null : km * 1000, await seqOf(date, d), reason]);
const statusCount = async (status: string, d: Db = db) =>
  Number(((await run(d, null, null, "select count(*)::int n from private.training_snapshots where status = $1", [status])).rows[0] as J).n);

async function dbThrough(withMine: boolean): Promise<Db> {
  const d = await emptyDb();
  await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (name < MIG || (withMine && name === MIG)) await d.exec(readFileSync(f, "utf8"));
  }
  await exec(d, USERS);
  return d;
}

beforeAll(async () => {
  db = await freshDb();
  await exec(db, USERS);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("저장 즉시 홈 공개", () => {
  it("처음엔 공개 없음, 입력 한 번이면 승인 없이 공개 7개 필드로 바로 나옴, 대기본 0", async () => {
    expect(await pub()).toBeNull();
    const today = await kst(0);
    const r = await set(today, 38.5);
    expect(r).toMatchObject({ changed: true });
    const p = await pub();
    expect(Object.keys(p!).sort()).toEqual(["approvedAt", "source", "stale", "today", "totalMeters", "trainingStartDate", "updatedOn"]);
    expect(p).toMatchObject({ totalMeters: 38500, today: { date: today, kind: "distance", meters: 38500 }, trainingStartDate: "TBD", stale: false, source: "admin_manual", approvedAt: today, updatedOn: today });
    expect(await statusCount("pending")).toBe(0);
    expect(await statusCount("approved")).toBe(1);
  });

  it("지난 날짜 더하기·고치기(사유 없이)·쉬는 날·지우기 모두 바로 반영, 공개본은 늘 하나", async () => {
    const d1 = await kst(1), d2 = await kst(2), today = await kst(0);
    await set(d1, 55.3);
    expect((await pub())!.totalMeters).toBe(93800);
    // 이미 공개된 날짜를 사유 없이 고친다(예전에는 REASON_REQUIRED)
    await set(d1, 53.6);
    expect((await pub())!.totalMeters).toBe(92100);
    await set(d2, null);
    expect((await pub())!.totalMeters).toBe(92100);
    await asUser(db, A, "public.training_admin_clear_entry($1::date, $2, $3)", [d1, await seqOf(d1), "오타"]);
    expect((await pub())!.totalMeters).toBe(38500);
    // 다른 관리자가 오늘을 쉬는 날로 바꿔도 바로 반영
    await set(today, null, B);
    expect(await pub()).toMatchObject({ totalMeters: 0, today: { date: today, kind: "rest" } });
    expect(await statusCount("approved")).toBe(1);
    expect(await statusCount("pending")).toBe(0);
  });

  it("시작일을 바꾸면 그 앞 날짜는 합계에서 빠진 값이 바로 공개, 미정으로 돌리면 다시 더함", async () => {
    const d3 = await kst(3), d1 = await kst(1);
    await set(d3, 10);
    await set(d1, 20);
    const before = (await pub())!.totalMeters as number;
    const v = Number(((await run(db, null, null, "select version from private.training_settings")).rows[0] as J).version);
    await asUser(db, A, "public.training_admin_set_start_date($1::date, $2, $3)", [d1, v, null]);
    const p = await pub();
    expect(p).toMatchObject({ trainingStartDate: d1 });
    expect(p!.totalMeters).toBe(before - 10000);
    await asUser(db, A, "public.training_admin_set_start_date($1::date, $2, $3)", [null, v + 1, null]);
    expect(await pub()).toMatchObject({ trainingStartDate: "TBD", totalMeters: before });
  });

  it("공개 값에 사유·입력자 id·Strava 글자 없음, 같은 값 다시 저장은 바뀜 없음(공개본 늘지 않음)", async () => {
    const today = await kst(0);
    await set(today, 12.345, A, "비밀 사유 글");
    const s = JSON.stringify(await pub());
    for (const bad of ["비밀 사유 글", A, B, "strava", "reason", "entered_by"]) expect(s, bad).not.toContain(bad);
    const n = Number(((await run(db, null, null, "select count(*)::int n from private.training_snapshots")).rows[0] as J).n);
    expect(await set(today, 12.345)).toMatchObject({ changed: false });
    expect(Number(((await run(db, null, null, "select count(*)::int n from private.training_snapshots")).rows[0] as J).n)).toBe(n);
    const bodies = (await run(db, null, null, "select p.prosrc from pg_proc p where p.proname in ('training_create_pending', 'training_admin_set_entry')")).rows as J[];
    expect(bodies).toHaveLength(2);
    for (const b of bodies) expect(String(b.prosrc).toLowerCase()).not.toContain("strava");
  });

  it("사건 기록: 저장마다 생성 → 승인(auto) 순서, 승인자 = 저장한 관리자", async () => {
    const rows = (await run(db, null, null, "select event_type, actor_id::text a, detail from private.training_events order by id desc limit 2")).rows as J[];
    expect(rows.map((r) => r.event_type)).toEqual(["snapshot_approved", "snapshot_superseded"]);
    const ap = (await run(db, null, null, "select approved_by::text b, created_by::text c from private.training_snapshots where status = 'approved'")).rows[0] as J;
    expect(ap.b).toBe(ap.c);
    expect(((await run(db, null, null, "select detail from private.training_events where event_type = 'snapshot_approved' order by id desc limit 1")).rows[0] as J).detail).toMatchObject({ auto: true });
  });

  it("권한 그대로: 회원은 저장 거절, anon은 저장 함수 실행 권한 없음, 공개 값 그대로", async () => {
    const before = JSON.stringify(await pub());
    await expect(set(await kst(0), 1, M)).rejects.toThrow();
    expect((await run(db, "anon", null, "select public.training_admin_set_entry(current_date, 'distance', 1000, null, null)")).code).toBe("42501");
    expect((await run(db, null, null, "select has_function_privilege('authenticated', 'private.training_create_pending(uuid, text, text)', 'execute') x")).rows[0]).toEqual({ x: false });
    expect(JSON.stringify(await pub())).toBe(before);
  });
});

describe("적용 때 한 번", () => {
  it("기록은 있는데 공개본이 없으면(옛 방식에서 승인 안 함) 적용하자마자 공개, 승인자 = 마지막 입력자", async () => {
    const d = await dbThrough(false);
    const day = await kst(1, d);
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 23700, null, null)", [day]);
    await asUser(d, B, "public.training_admin_set_entry($1::date, 'distance', 32300, null, null)", [await kst(2, d)]);
    expect(await pub(d)).toBeNull(); // 옛 방식: 대기본만 있음
    expect(await statusCount("pending", d)).toBe(1);
    await d.exec(readFileSync(join(ROOT, "supabase", "migrations", MIG), "utf8"));
    expect(await pub(d)).toMatchObject({ totalMeters: 56000 });
    expect(await statusCount("pending", d)).toBe(0);
    expect(((await run(d, null, null, "select approved_by::text b from private.training_snapshots where status = 'approved'")).rows[0] as J).b).toBe(B);
    await d.close();
  });

  it("운영 묶음 왕복: before → APPLY → after(applied_ok) → 다시 APPLY 멈춤 → ROLLBACK → before → 다시 ROLLBACK 멈춤", async () => {
    const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "training-auto-publish", n), "utf8");
    const pre = async (d: Db) => ((await run(d, null, null, ops("PRECHECK.sql"))).rows[0] as J).j as J;
    const d = await dbThrough(false);
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 5000, null, null)", [await kst(0, d)]);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, entries: 1, approved: 0, pending: 1, client_open: false });
    await d.exec(ops("APPLY.sql"));
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, entries: 1, approved: 1, pending: 0 });
    expect(await pub(d)).toMatchObject({ totalMeters: 5000 });
    await expect(d.exec(ops("APPLY.sql"))).rejects.toThrow(/적용 전 상태가 아닙니다/);
    await d.exec("rollback").catch(() => undefined);
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true });
    await d.exec(ops("ROLLBACK.sql"));
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await pub(d)).toMatchObject({ totalMeters: 5000 }); // 데이터는 그대로, 공개본 남음
    // 되돌린 뒤에는 다시 승인 단계: 입력하면 대기본만 생기고 공개 값은 그대로
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 7000, null, null)", [await kst(1, d)]);
    expect(await pub(d)).toMatchObject({ totalMeters: 5000 });
    await expect(d.exec(ops("ROLLBACK.sql"))).rejects.toThrow(/적용한 판이 아닙니다/);
    await d.exec("rollback").catch(() => undefined);
    // 되돌린 함수 본문 = 앞 판 migration 본문(새로 만든 DB와 같음)
    const ref = await dbThrough(false);
    const body = async (x: Db) => (await run(x, null, null, "select string_agg(md5(p.prosrc), ',' order by p.proname) m from pg_proc p where p.proname in ('training_create_pending', 'training_admin_set_entry')")).rows[0];
    expect(await body(d)).toEqual(await body(ref));
    await ref.close();
    await d.close();
  });

  it("R2 섞인 상태(공개 1 + 대기 1) 한 격리 DB에서 사전 → 적용 → 사후 → 저장 즉시 공개 → 역절차", async () => {
    const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "training-auto-publish", n), "utf8");
    const pre = async (x: Db) => ((await run(x, null, null, ops("PRECHECK.sql"))).rows[0] as J).j as J;
    const d = await dbThrough(false);
    // 옛 방식: 입력 → 대기본 승인(공개 1) → 새 입력(대기 1)
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 10000, null, null)", [await kst(2, d)]);
    const p1 = (await run(d, null, null, "select id::text i, content_digest g from private.training_snapshots where status = 'pending'")).rows[0] as J;
    await asUser(d, B, "public.training_admin_approve($1::uuid, $2, null)", [p1.i, p1.g]);
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 20000, null, null)", [await kst(1, d)]);
    const pend = ((await run(d, null, null, "select id::text i from private.training_snapshots where status = 'pending'")).rows[0] as J).i;
    const pubBefore = JSON.stringify(await pub(d));
    expect(await pub(d)).toMatchObject({ totalMeters: 10000 });
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, entries: 2, approved: 1, pending: 1 });
    const evBefore = Number(((await run(d, null, null, "select count(*)::int n from private.training_events")).rows[0] as J).n);

    await d.exec(ops("APPLY.sql"));
    // 사후: 공개본은 같은 행·같은 값, 대기본은 이력(superseded)으로 남고 대기 0
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, entries: 2, approved: 1, pending: 0 });
    expect(JSON.stringify(await pub(d))).toBe(pubBefore);
    expect(((await run(d, null, null, "select id::text i from private.training_snapshots where status = 'approved'")).rows[0] as J).i).toBe(p1.i);
    expect((await run(d, null, null, "select status, decided_by::text b from private.training_snapshots where id = $1::uuid", [pend])).rows[0]).toEqual({ status: "superseded", b: A });
    const ev = (await run(d, null, null, "select event_type, snapshot_id::text s, actor_id::text a, detail from private.training_events where id > $1 order by id", [evBefore])).rows as J[];
    expect(ev).toEqual([{ event_type: "snapshot_superseded", s: pend, a: A, detail: { from: "pending", by: "auto_publish_migration" } }]);
    // 다시 APPLY는 멈추고(바뀜 0), migration 본문만 다시 돌려도 바뀜 0(이미 없는 대기)
    await expect(d.exec(ops("APPLY.sql"))).rejects.toThrow(/적용 전 상태가 아닙니다/);
    await d.exec("rollback").catch(() => undefined);
    await d.exec(readFileSync(join(ROOT, "supabase", "migrations", MIG), "utf8"));
    expect(Number(((await run(d, null, null, "select count(*)::int n from private.training_events")).rows[0] as J).n)).toBe(evBefore + 1);
    expect(JSON.stringify(await pub(d))).toBe(pubBefore);

    // 이후 저장은 바로 공개(대기였던 20km까지 세 날짜 합 35km)
    await asUser(d, B, "public.training_admin_set_entry($1::date, 'distance', 5000, null, null)", [await kst(0, d)]);
    expect(await pub(d)).toMatchObject({ totalMeters: 35000 });
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, approved: 1, pending: 0 });

    // 역절차: before로 돌아가고 공개본은 남음, 다시 ROLLBACK은 멈춤
    await d.exec(ops("ROLLBACK.sql"));
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, approved: 1, pending: 0 });
    expect(await pub(d)).toMatchObject({ totalMeters: 35000 });
    await expect(d.exec(ops("ROLLBACK.sql"))).rejects.toThrow(/적용한 판이 아닙니다/);
    await d.exec("rollback").catch(() => undefined);
    await d.close();
  });

  it("R2 공개 1 + 대기 0(이미 없는 대기): 적용해도 공개본·이력 그대로", async () => {
    const d = await dbThrough(false);
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 7000, null, null)", [await kst(1, d)]);
    const p1 = (await run(d, null, null, "select id::text i, content_digest g from private.training_snapshots where status = 'pending'")).rows[0] as J;
    await asUser(d, A, "public.training_admin_approve($1::uuid, $2, null)", [p1.i, p1.g]);
    const snap = async () => JSON.stringify((await run(d, null, null, "select id, status, approved_at, decided_at from private.training_snapshots order by created_at, id")).rows);
    const before = await snap();
    const ev = Number(((await run(d, null, null, "select count(*)::int n from private.training_events")).rows[0] as J).n);
    await d.exec(readFileSync(join(ROOT, "supabase", "operations", "training-auto-publish", "APPLY.sql"), "utf8"));
    expect(await snap()).toBe(before);
    expect(Number(((await run(d, null, null, "select count(*)::int n from private.training_events")).rows[0] as J).n)).toBe(ev);
    expect(await pub(d)).toMatchObject({ totalMeters: 7000 });
    await d.close();
  });

  it("기록이 없으면 아무것도 안 함, 이미 공개본이 있으면 그대로(다시 적용해도 같음)", async () => {
    const d = await dbThrough(false);
    await d.exec(readFileSync(join(ROOT, "supabase", "migrations", MIG), "utf8"));
    expect(await pub(d)).toBeNull();
    expect(Number(((await run(d, null, null, "select count(*)::int n from private.training_snapshots")).rows[0] as J).n)).toBe(0);
    await asUser(d, A, "public.training_admin_set_entry($1::date, 'distance', 1000, null, null)", [await kst(0, d)]);
    const id = ((await run(d, null, null, "select id::text i from private.training_snapshots where status = 'approved'")).rows[0] as J).i;
    await d.exec(readFileSync(join(ROOT, "supabase", "migrations", MIG), "utf8"));
    expect(((await run(d, null, null, "select id::text i from private.training_snapshots where status = 'approved'")).rows[0] as J).i).toBe(id);
    await d.close();
  });
});
