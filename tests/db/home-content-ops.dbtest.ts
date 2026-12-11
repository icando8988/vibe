/**
 * HOME-CONTENT 운영 준비물(supabase/operations/home-content) 왕복 — 모두 가짜 자료.
 * before → APPLY → after(새로 만든 DB와 같음, POSTCHECK ok·is_default) → 다시 APPLY 멈춤 → 관리자 저장 → POSTCHECK 반영
 * → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤. 적용 전 POSTCHECK는 오류(정상). 네 파일 CR 0, APPLY 가운데 = migration 바이트.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261211160000_home_content.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "home-content", n), "utf8");
const A = "00000000-0000-4000-8000-0000000082a1";

async function dbUpTo(through: boolean): Promise<Db> {
  const d = await emptyDb();
  await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (name < MIG_NAME || (through && name === MIG_NAME)) await d.exec(readFileSync(f, "utf8"));
  }
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${A}', now());
    update public.profiles set approval_status = 'approved' where id = '${A}';
    insert into public.role_assignments (user_id, role) values ('${A}', 'admin');`);
  return d;
}
const SNAP = `
select 'fn' k, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v, md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname in ('public', 'private') and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname in ('public', 'private') and co.contype <> 'n'
union all select 'rel', n.nspname || '.' || c.relname, c.relkind::text || c.relrowsecurity::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind in ('r', 'i', 'S')
union all select 'trg', c.relname || '.' || g.tgname, g.tgtype::text from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and not g.tgisinternal
union all select 'tpriv', c.relname || ':' || r.rolname, has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE')::text from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join pg_roles r where n.nspname = 'private' and c.relkind = 'r' and r.rolname in ('anon', 'authenticated', 'service_role')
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

describe("HOME-CONTENT 운영 준비물", () => {
  it("APPLY 가운데는 migration 바이트 그대로, 네 파일 모두 CR 0", () => {
    const a = ops("APPLY.sql");
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    expect(a.slice(a.indexOf("end $guard$;\n\n") + "end $guard$;\n\n".length, a.lastIndexOf("commit;\n"))).toBe(mig + "\n");
    for (const n of ["PRECHECK.sql", "APPLY.sql", "ROLLBACK.sql", "POSTCHECK.sql", "../../migrations/" + MIG_NAME]) expect(ops(n).includes("\r"), n).toBe(false);
  });

  it("before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → 저장 반영 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(false);
    expect(await last(d, ops("PRECHECK.sql"))).toEqual({ state: "before", ok_to_apply: true, applied_ok: false, admin_fn: true, objects_present: 0, objects_total: 15 });
    expect(await fails(d, ops("POSTCHECK.sql"))).not.toBeNull();
    const s0 = await snapOf(d);

    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, objects_present: 15 });
    expect(await last(d, ops("POSTCHECK.sql"))).toEqual({
      rows: 1, version: 1, events: 0, content_valid: true, is_default: true, public_keys: ["hero", "metrics"], goal_ok: true,
      anon_public: true, auth_public: true, anon_admin: false, auth_admin: true, service_any: false, table_priv_any: false, triggers: 4, rls_on: true, ok: true,
    });
    const ref = await dbUpTo(true);
    expect(await snapOf(d)).toBe(await snapOf(ref));
    await ref.close();

    const s1 = await snapOf(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("HOME-CONTENT: 적용 전 상태가 아닙니다");
    expect(await snapOf(d)).toBe(s1);

    // 관리자 저장 한 번 → POSTCHECK가 version·감사·is_default로 보여 줌(ok는 그대로)
    await d.exec(`begin; select set_config('request.jwt.claim.sub', '${A}', true); set local role authenticated;
      select public.home_content_admin_save(jsonb_set(public.home_content_public() #- '{metrics,trainingGoalMeters}', '{hero,departureDate}', '"2028-03-01"'), 1, '시험');
      commit;`);
    expect(await last(d, ops("POSTCHECK.sql"))).toMatchObject({ version: 2, events: 1, is_default: false, content_valid: true, ok: true });

    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snapOf(d)).toBe(s0);
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("HOME-CONTENT ROLLBACK: 적용한 판이 아닙니다");
    // 되돌린 뒤 다시 적용 가능
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await last(d, ops("POSTCHECK.sql"))).toMatchObject({ version: 1, events: 0, is_default: true, ok: true });
    await d.close();
  }, 120_000);

  it("일부만 있으면 partial, APPLY는 아무것도 바꾸지 않고 멈춤", async () => {
    const d = await dbUpTo(false);
    await d.exec("create function public.home_content_public() returns jsonb language sql as $$ select null::jsonb $$;");
    expect(await last(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false, applied_ok: false, objects_present: 1 });
    const s = await snapOf(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("HOME-CONTENT: 적용 전 상태가 아닙니다");
    expect(await snapOf(d)).toBe(s);
    await d.close();
  }, 120_000);
});
