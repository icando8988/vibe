/**
 * STRAVA-PUBLIC 운영 준비물(supabase/operations/strava-public) 왕복 — 모두 가짜 자료.
 * before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤,
 * 데이터 보존(연결·활동 줄·감사 기록), 옛 줄은 적용 뒤 visibility null, POSTCHECK 닫힘 확인.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261211150000_strava_public_snapshot.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "strava-public", n), "utf8");
const A = "00000000-0000-4000-8000-0000000059a1";
const ATH = "900000001";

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
select 'fn' k, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v, md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname in ('public', 'private') and co.contype <> 'n'
union all select 'rel', n.nspname || '.' || c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind in ('r', 'i')
order by 1, 2, 3`;

const snapOf = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${r.k} ${r.v} ${r.x}`).join("\n");
const last = async (d: Db, sql: string) => {
  const r = (await d.exec(sql)) as { rows: Record<string, unknown>[] }[];
  return r[r.length - 1]!.rows[0]!.j as Record<string, unknown>;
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
/** 적용 전 DB에 연결 1개·활동 2줄(옛 9칸 넣기)·관리자 1명 */
async function seed(d: Db) {
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${A}', now());
    update public.profiles set approval_status = 'approved' where id = '${A}';
    insert into public.role_assignments (user_id, role) values ('${A}', 'admin');
    set role service_role;
    select public.strava_service_save_connection('${A}', ${ATH}, 'activity:read', 'connected', 1, 1, 'RkFLRUZBS0VGQUtFRkFLRQ==', 'MTIzNDU2Nzg5MDEy', 'MTIzNDU2Nzg5MDEyMzQ1Ng==', now() + interval '6 hours');
    select public.strava_service_put_activity(${ATH}, 991900000001, 'Ride', (now() at time zone 'Asia/Seoul')::date, now(), 40000, 3600, 100, false);
    select public.strava_service_put_activity(${ATH}, 991900000002, 'Ride', (now() at time zone 'Asia/Seoul')::date - 1, now(), 20000, 3600, 100, false);
    reset role;
    update private.strava_connection set last_sync_at = now() where id = 1;`);
}

describe("STRAVA-PUBLIC 운영 준비물", () => {
  it("APPLY 가운데는 migration 바이트 그대로, 네 파일 모두 CR 0", () => {
    const a = ops("APPLY.sql");
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    expect(a.slice(a.indexOf("end $guard$;\n\n") + "end $guard$;\n\n".length, a.lastIndexOf("commit;\n"))).toBe(mig + "\n");
    for (const n of ["PRECHECK.sql", "APPLY.sql", "ROLLBACK.sql", "POSTCHECK.sql"]) expect(ops(n).includes("\r"), n).toBe(false);
  });
  it("before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(false);
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, connected: false, activities: 0, vis_everyone: null });
    const s0 = await snapOf(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, vis_everyone: 0, vis_null: 0 });
    expect(await last(d, ops("POSTCHECK.sql"))).toMatchObject({ public_enabled: false, snapshot_null: true, closed_ok: true, shape_ok: true });
    const ref = await dbUpTo(true);
    expect(await snapOf(d)).toBe(await snapOf(ref));
    await ref.close();
    const s1 = await snapOf(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("STRAVA-PUBLIC: 적용 전 상태가 아닙니다");
    expect(await snapOf(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snapOf(d)).toBe(s0);
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("STRAVA-PUBLIC ROLLBACK: 적용한 판이 아닙니다");
    // 적용 전에 POSTCHECK를 돌리면 없는 함수 때문에 오류(정상)
    expect(await fails(d, ops("POSTCHECK.sql"))).not.toBeNull();
    await d.close();
  });
  it("데이터 보존: 옛 줄은 적용 뒤 visibility null이라 스위치를 켜도 null, 새로 받으면 공개, ROLLBACK 뒤에도 연결·활동 줄·감사 기록 남음", async () => {
    const d = await dbUpTo(false);
    await seed(d);
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true, connected: true, conn_state: "connected", activities: 2, in_window: 2 });
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ applied_ok: true, activities: 2, vis_everyone: 0, vis_null: 2, public_in_window: 0 });
    await d.exec(`set role service_role; select public.strava_admin_set_public('${A}', true); reset role;`);
    expect(await last(d, ops("POSTCHECK.sql"))).toMatchObject({ public_enabled: true, generation_match: true, tombstones: 0, vis_null: 2, public_in_window: 0, snapshot_null: true, closed_ok: true });
    // 새 수집(관리자 화면 열기)이 everyone으로 다시 넣은 줄만 공개
    await d.exec(`set role service_role;
      select public.strava_service_put_activity(${ATH}, 991900000001, 'Ride', (now() at time zone 'Asia/Seoul')::date, now(), 40000, 3600, 100, false, 'everyone', public.strava_service_fetch_ticket());
      select public.strava_service_put_activity(${ATH}, 991900000002, 'Ride', (now() at time zone 'Asia/Seoul')::date - 1, now(), 20000, 3600, 100, false, 'followers_only', public.strava_service_fetch_ticket());
      reset role;`);
    expect(await last(d, ops("POSTCHECK.sql"))).toMatchObject({ vis_everyone: 1, vis_hidden: 1, vis_null: 0, public_in_window: 1, snapshot_null: false, snapshot_state: "ok", snapshot_activities: 1, snapshot_truncated: false, shape_ok: true });
    // 같은 계정으로 다시 연결하면 세대가 달라져 null(다시 켜야 함)
    await d.exec(`set role service_role; select public.strava_service_save_connection('${A}', ${ATH}, 'activity:read', 'connected', 1, 1, 'RkFLRUZBS0VGQUtFRkFLRQ==', 'MTIzNDU2Nzg5MDEy', 'MTIzNDU2Nzg5MDEyMzQ1Ng==', now() + interval '6 hours'); reset role;`);
    expect(await last(d, ops("POSTCHECK.sql"))).toMatchObject({ public_enabled: true, generation_match: false, snapshot_null: true, closed_ok: true });
    // 스위치가 켜진 채여도 ROLLBACK 가능, 연결·활동·감사 기록은 남음
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", connected: true, activities: 2, vis_everyone: null });
    expect(Number((await d.query("select count(*)::int n from public.audit_events where action = 'strava.public_on'")).rows[0]!.n)).toBe(1);
    await d.close();
  });
  it("부분 상태(칸만 먼저 생김)는 partial이고 APPLY·ROLLBACK 모두 멈춤", async () => {
    const d = await dbUpTo(false);
    await d.exec("alter table private.strava_activities add column visibility text");
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false, applied_ok: false });
    expect(await fails(d, ops("APPLY.sql"))).toContain("적용 전 상태가 아닙니다");
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("적용한 판이 아닙니다");
    await d.close();
    // 이벤트 받기 함수만 새 본문(HOME-STRAVA 표시)으로 먼저 바뀐 상태도 partial
    const e = await dbUpTo(false);
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    const a = mig.indexOf("create or replace function public.strava_service_receive_event(");
    await e.exec(mig.slice(a, mig.indexOf("$$;", a) + 3));
    expect(await last(e, ops("PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false });
    expect(await fails(e, ops("APPLY.sql"))).toContain("적용 전 상태가 아닙니다");
    await e.close();
  });
});
