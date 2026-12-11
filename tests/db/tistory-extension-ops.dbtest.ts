/**
 * 티스토리 확장 운영 SQL(Claude-back, 2026-12-11, Codex-master msg_33419c45abef).
 * 운영 main(허브 네 묶음·홈 편집까지 들어간 상태)에 5번째로 supabase/operations/tistory-extension의 APPLY를 넣고 되돌린다.
 * PRECHECK before → APPLY → POSTCHECK ok → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음(구조·기존 자료) → 다시 ROLLBACK 멈춤 → 다시 APPLY.
 * 발행 작업 기록 보호, 부분 상태, 앞 묶음 없음, 중간 실패 끼우기, CRLF 운영 본문, 4번 ROLLBACK 순서.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type J = Record<string, unknown>;
const MIG = "20261211170000_tistory_extension.sql";
const HANDOFF = "20261210170000_publish_hub_blog_images_handoff.sql";
const rd = (p: string) => readFileSync(join(ROOT, p), "utf8");
const ops = (f: string) => rd(`supabase/operations/tistory-extension/${f}`);
const STUB = rd("tests/db/supabase-stub.sql");
const STORAGE = rd("tests/db/storage-real-standin.sql");
const ADMIN = "00000000-0000-4000-8000-00000000e0a1";

/** 운영 main 상태: 티스토리 migration만 뺀 전부(이름순) + 허브 사진 보관함. skip에 든 파일도 뺀다. */
async function mainDb(skip: string[] = []): Promise<Db> {
  const d = await emptyDb();
  await d.exec(STUB);
  await d.exec(STORAGE);
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (name === MIG || skip.includes(name)) continue;
    await d.exec(readFileSync(f, "utf8"));
  }
  await d.exec(rd("supabase/operations/publish-hub-images/APPLY.sql"));
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now());
    update public.profiles set approval_status = 'approved' where id = '${ADMIN}';
    insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin');`);
  return d;
}

const SNAP = `
select 'fn' k, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v,
  md5(replace(p.prosrc, chr(13), '')) || ' ' || p.prosecdef::text || ' ' || coalesce(array_to_string(p.proconfig, ','), '') x
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'tpriv', c.relname || ':' || r.rolname || ':' || pr.p, has_table_privilege(r.oid, c.oid, pr.p)::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join pg_roles r cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) pr(p)
  where n.nspname = 'public' and c.relkind = 'r' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'col', c.relname || '.' || a.attname, format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull::text || ' ' || coalesce(pg_get_expr(ad.adbin, ad.adrelid), '')
  from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
  where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid)
  from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public' and co.contype <> 'n'
union all select 'idx', c.relname, pg_get_indexdef(c.oid) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'i'
union all select 'trg', r.relname || '.' || t.tgname, pg_get_triggerdef(t.oid)
  from pg_trigger t join pg_class r on r.oid = t.tgrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public' and not t.tgisinternal
union all select 'pol', pl.tablename || '.' || pl.policyname, coalesce(pl.qual, '') || ' / ' || coalesce(pl.with_check, '') || ' ' || pl.cmd from pg_policies pl where pl.schemaname = 'public'
union all select 'rls', c.relname, c.relrowsecurity::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'
order by 1, 2, 3`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${(r as J).k} ${(r as J).v} ${(r as J).x}`).join("\n");
const lastRow = async (d: Db, sql: string) => {
  const r = (await d.exec(sql)) as { rows: J[] }[];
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
async function svc(d: Db, fn: string, params: unknown[]): Promise<J> {
  await d.exec("begin");
  try {
    await d.exec("set local role service_role");
    const r = await d.query(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(", ")}) r`, params);
    await d.exec("commit");
    return (r.rows[0] as J).r as J;
  } catch (e) {
    await d.exec("rollback");
    throw e;
  }
}
/** 기존 운영 자료: 허브 원문 둘·대상 둘(티스토리 하나), 게시 스위치 꺼짐 */
async function seed(d: Db): Promise<string> {
  const a = await svc(d, "publish_hub_save_item", [ADMIN, null, null, "원더풀 1일차", "<p>본문</p>", "", ["여행"], "[]", null, null]);
  expect(a.ok, JSON.stringify(a)).toBe(true);
  const b = await svc(d, "publish_hub_save_item", [ADMIN, null, null, "사진 없는 글", "<p>글</p>", "요약", [], "[]", null, "https://wonderfulodyssey.com/b"]);
  expect(b.ok, JSON.stringify(b)).toBe(true);
  const t = await svc(d, "publish_hub_save_target", [ADMIN, (a.item as J).id, "tistory", JSON.stringify({ title: "원더풀 1일차", html: "<p>본문</p>", tags: ["여행"] }), null]);
  expect(t.ok, JSON.stringify(t)).toBe(true);
  const u = await svc(d, "publish_hub_save_target", [ADMIN, (b.item as J).id, "threads", JSON.stringify({ text: "쓰레드 글", image: null }), null]);
  expect(u.ok, JSON.stringify(u)).toBe(true);
  return ((t.target ?? t.item) as J).id as string;
}
const DATA = `
select 'item ' || i.id || ' ' || md5(row(i.title, i.body_html, i.summary, i.tags, i.version, i.updated_at)::text) s from public.publish_hub_items i
union all select 'target ' || t.id || ' ' || md5(row(t.item_id, t.platform, t.preview, t.status, t.version, t.updated_at)::text) from public.publish_hub_targets t
union all select 'switch ' || c.scope || ' ' || c.live_enabled from public.distribution_runtime_controls c
union all select 'audit ' || count(*) from public.audit_events
order by 1`;
const data = async (d: Db) => (await d.query(DATA)).rows.map((r) => (r as J).s).join("\n");
const ROLLBACK4 = rd("supabase/operations/publish-hub-blog-images-handoff/ROLLBACK.sql");

describe("티스토리 확장 운영 SQL", () => {
  it("APPLY 가운데 = migration 바이트, CR 0, 다섯 파일 모두 있음", () => {
    const apply = ops("APPLY.sql");
    const mig = rd(`supabase/migrations/${MIG}`);
    expect(apply.slice(apply.indexOf("$guard$;\n") + 9, apply.lastIndexOf("commit;\n"))).toBe(mig);
    expect(apply.startsWith("-- ") && apply.trimEnd().endsWith("commit;")).toBe(true);
    for (const f of ["README.md", "PRECHECK.sql", "APPLY.sql", "POSTCHECK.sql", "ROLLBACK.sql"]) expect(ops(f).includes("\r"), f).toBe(false);
  });

  it("before → APPLY → POSTCHECK ok → 다시 APPLY 멈춤 → ROLLBACK → 구조·자료 그대로 → 다시 ROLLBACK 멈춤 → 다시 APPLY = 이름순", async () => {
    const d = await mainDb();
    await seed(d);
    const s0 = await snap(d);
    const d0 = await data(d);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", prerequisites_ok: true, ok_to_apply: true, applied_ok: false, tistory_switch: false });
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, tistory_switch: false });
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toEqual({ ok: true, rollback_blockers: 0, connections_lost_on_rollback: 0 });
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("이미 있습니다");
    expect(await snap(d)).toBe(s1);
    // 이름순(시험 도구) DB와 구조가 같다
    const ref = await emptyDb();
    await ref.exec(STUB);
    await ref.exec(STORAGE);
    for (const f of migrationFiles()) await ref.exec(readFileSync(f, "utf8"));
    expect(s1).toBe(await snap(ref));
    await ref.close();
    expect(await data(d)).toBe(d0);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await data(d)).toBe(d0);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("적용된 상태가 아닙니다");
    expect(await snap(d)).toBe(s0);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await snap(d)).toBe(s1);
    await d.close();
  });

  it("발행 작업 기록이 있으면 ROLLBACK 멈춤(아무것도 안 바뀜), 블로그 연결만 있으면 되돌리고 연결은 지워짐", async () => {
    const d = await mainDb();
    const target = await seed(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await svc(d, "tistory_extension_web", [ADMIN, "connect", JSON.stringify({ blogName: "owner-blog", tokenHash: "e".repeat(64) })])).toMatchObject({ ok: true });
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toEqual({ ok: true, rollback_blockers: 0, connections_lost_on_rollback: 1 });
    await d.query(`insert into public.tistory_extension_jobs (target_id, user_id, blog_name, package_hash, target_version, state, url)
      values ($1, $2, 'owner-blog', $3, 1, 'published', 'https://owner-blog.tistory.com/1')`, [target, ADMIN, "a".repeat(64)]);
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true, rollback_blockers: 1 });
    const s = await snap(d);
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("발행 작업 기록");
    expect(await snap(d)).toBe(s);
    expect((await d.query("select count(*)::int n from public.tistory_extension_jobs")).rows[0]).toEqual({ n: 1 });
    await d.exec("delete from public.tistory_extension_jobs");
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect((await d.query("select to_regclass('public.tistory_extension_connections') is null gone")).rows[0]).toEqual({ gone: true });
    await d.close();
  });

  it("앞 묶음(4번 인계 표) 없이는 PRECHECK prerequisites false, APPLY 멈추고 아무것도 안 바뀜", async () => {
    const d = await mainDb([HANDOFF]);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", prerequisites_ok: false, ok_to_apply: false });
    const s = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("블로그 사진·인계(4번)");
    expect(await snap(d)).toBe(s);
    await d.close();
  });

  it("일부만 있는 상태·지문이 다른 함수는 partial, APPLY·ROLLBACK 멈춤", async () => {
    const d = await mainDb();
    await d.exec("create table public.tistory_extension_jobs (x int)");
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false, applied_ok: false });
    const s = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("이미 있습니다");
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("적용된 상태가 아닙니다");
    expect(await snap(d)).toBe(s);
    await d.exec("drop table public.tistory_extension_jobs");
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    await d.exec("create or replace function public.tistory_extension_web(p_actor uuid, p_action text, p_data jsonb default '{}'::jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$");
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial" });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("적용된 상태가 아닙니다");
    await d.close();
  });

  it("APPLY 끝 commit 직전에 실패를 끼우면 전부 되돌아감", async () => {
    const d = await mainDb();
    const s = await snap(d);
    const apply = ops("APPLY.sql");
    const at = apply.lastIndexOf("commit;\n");
    expect(at).toBeGreaterThan(apply.indexOf("grant execute on function public.tistory_extension_web"));
    expect(await fails(d, `${apply.slice(0, at)}select 1 / 0;\n${apply.slice(at)}`)).toContain("division by zero");
    expect(await snap(d)).toBe(s);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before" });
    await d.close();
  });

  it("운영 함수 본문이 CRLF여도 같은 지문(after), ROLLBACK 통과", async () => {
    const d = await mainDb();
    await d.exec(rd(`supabase/migrations/${MIG}`).replace(/\n/g, "\r\n"));
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after", applied_ok: true });
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    await d.close();
  });

  it("티스토리가 있으면 4번 ROLLBACK 멈춤(인계 표 남음), 티스토리 ROLLBACK 뒤에는 4번 ROLLBACK 통과", async () => {
    const d = await mainDb();
    await seed(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    const s = await snap(d);
    expect(await fails(d, ROLLBACK4)).toContain("티스토리 확장");
    expect(await snap(d)).toBe(s);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    await d.exec("create function public.tistory_extension_request(text, text, uuid, jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$");
    expect(await fails(d, ROLLBACK4)).toContain("티스토리 확장");
    expect((await d.query("select to_regclass('public.publish_hub_handoffs') is not null present")).rows[0]).toEqual({ present: true });
    await d.exec("drop function public.tistory_extension_request(text, text, uuid, jsonb)");
    expect(await fails(d, ROLLBACK4)).toBeNull();
    expect((await d.query("select to_regclass('public.publish_hub_handoffs') is null gone")).rows[0]).toEqual({ gone: true });
    await d.close();
  });
});
