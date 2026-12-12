/**
 * 허브 DB 네 묶음 운영 반영 연쇄(Claude-back, 2026-12-11, Codex-master msg_f1c99c68e8d4).
 * 운영은 main의 migration(20261211… 포함)이 이미 들어간 상태에서 1 kit_wordpress → 2 image_cleanup_guards → 3 common_source → 4 blog_images_handoff를
 * 각 operations 폴더의 APPLY.sql로 넣는다. 이름순(시험 도구)과 순서가 다르므로 그 순서로 쌓아 결과가 같은지 본다.
 * storage는 Supabase 실제 모양 대역(storage-real-standin.sql: 칸 전부·이름 길이 트리거·RLS·직접 삭제 막기 트리거).
 * 3·4 운영 준비물: PRECHECK before → APPLY → POSTCHECK ok → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음(구조·기존 자료) → 다시 ROLLBACK 멈춤 → 다시 APPLY.
 * 부분·중복 적용 차단, 중간 실패 끼우기, 되돌리기 막는 자료, CRLF 운영 본문.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type J = Record<string, unknown>;
const NEW = [
  "20261210140000_kit_wordpress.sql",
  "20261210150000_publish_hub_image_cleanup_guards.sql",
  "20261210160000_publish_hub_common_source.sql",
  "20261210170000_publish_hub_blog_images_handoff.sql",
];
/** 네 묶음 뒤에 오는 후보 migration(운영 main에 아직 없음, 4번 표를 씀). 운영에서는 4 APPLY 다음에 넣는다. */
const AFTER = [
  "20261211170000_tistory_extension.sql",
  // 구글 블로거 되살림(2026-12-12): 1번 묶음의 wba_posts·허브 스위치를 넓히므로 네 묶음 뒤에 넣는다.
  "20261212130100_kit_blogger.sql",
];
const OPS = ["kit-wordpress", "publish-hub-image-cleanup-guards", "publish-hub-common-source", "publish-hub-blog-images-handoff"];
const rd = (p: string) => readFileSync(join(ROOT, p), "utf8");
const ops = (dir: string, f: string) => rd(`supabase/operations/${dir}/${f}`);
const STUB = rd("tests/db/supabase-stub.sql");
const STORAGE = rd("tests/db/storage-real-standin.sql");
const ADMIN = "00000000-0000-4000-8000-00000000e0a1";
const P = (n: number) => `hub/${n.toString(16).padStart(32, "0")}.jpg`;

/** 운영 main 상태: main의 migration 전부(이름순) + 허브 사진 보관함 운영 APPLY. crlf에 든 파일은 CRLF로 넣음(운영 함수 본문 대비) */
async function mainDb(crlf: string[] = []): Promise<Db> {
  const d = await emptyDb();
  await d.exec(STUB);
  await d.exec(STORAGE);
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (NEW.includes(name) || AFTER.includes(name)) continue;
    const sql = readFileSync(f, "utf8");
    await d.exec(crlf.includes(name) ? sql.replace(/\n/g, "\r\n") : sql);
  }
  await d.exec(ops("publish-hub-images", "APPLY.sql"));
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now());
    update public.profiles set approval_status = 'approved' where id = '${ADMIN}';
    insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin');`);
  return d;
}
/** 운영 순서로 n번째 묶음까지 APPLY */
async function upTo(d: Db, n: number) {
  for (let i = 0; i < n; i++) await d.exec(ops(OPS[i]!, "APPLY.sql"));
}
/** 이름순(시험 도구와 같은 순서)으로 후보 migration 전부 */
async function nameOrderDb(): Promise<Db> {
  const d = await emptyDb();
  await d.exec(STUB);
  await d.exec(STORAGE);
  for (const f of migrationFiles()) await d.exec(readFileSync(f, "utf8"));
  return d;
}

const SNAP = `
select 'fn' k, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v,
  md5(replace(p.prosrc, chr(13), '')) || ' ' || p.prosecdef::text || ' ' || coalesce(array_to_string(p.proconfig, ','), '') || ' ' || p.provolatile::text x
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
/** 기존 운영 자료: 사진 있는 원문(한 번 고침)·사진 없는 원문·초안 둘 */
async function seed(d: Db) {
  for (const n of [1, 2, 3]) await d.query(`insert into storage.objects (bucket_id, name, metadata) values ('publish-hub', $1, '{"size":"1000"}')`, [P(n)]);
  const a = (await svc(d, "publish_hub_save_item", [ADMIN, null, null, "원더풀 1일차", "<p>본문</p>", "", ["여행"], JSON.stringify([{ path: P(1), alt: "" }, { path: P(2), alt: "" }]), 0, null])) as J;
  expect(a.ok, JSON.stringify(a)).toBe(true);
  const aItem = a.item as J;
  const a2 = await svc(d, "publish_hub_save_item", [ADMIN, aItem.id, 1, "원더풀 1일차(고침)", "<p>고친 본문</p>", "", ["여행"], JSON.stringify([{ path: P(1), alt: "" }]), 0, null]);
  expect(a2.ok, JSON.stringify(a2)).toBe(true);
  const b = await svc(d, "publish_hub_save_item", [ADMIN, null, null, "사진 없는 글", "<p>글</p>", "요약", [], "[]", null, "https://wonderfulodyssey.com/b"]);
  expect(b.ok, JSON.stringify(b)).toBe(true);
  for (const [item, platform, preview] of [[aItem.id, "threads", { text: "쓰레드 글", image: P(3) }], [(b.item as J).id, "instagram", { text: "인스타 글", image: null }]] as const) {
    const t = await svc(d, "publish_hub_save_target", [ADMIN, item, platform, JSON.stringify(preview), null]);
    expect(t.ok, JSON.stringify(t)).toBe(true);
  }
}
/** 기존 칸만 본 자료(적용 전 칸 목록 기준) */
const DATA = `
select 'item ' || i.id || ' ' || md5(row(i.title, i.body_html, i.summary, i.tags, i.images, i.cover_index, i.link_url, i.version, i.created_by, i.created_at, i.updated_at, i.updated_by, i.archived_at)::text) s from public.publish_hub_items i
union all select 'target ' || t.id || ' ' || md5(row(t.item_id, t.platform, t.preview, t.status, t.scheduled_at, t.version, t.updated_at)::text) from public.publish_hub_targets t
union all select 'obj ' || o.bucket_id || '/' || o.name from storage.objects o
union all select 'audit ' || count(*) from public.audit_events
order by 1`;
const data = async (d: Db) => (await d.query(DATA)).rows.map((r) => (r as J).s).join("\n");

describe("운영 순서(main 전부 → 1 → 2 → 3 → 4) = 이름순", () => {
  it("네 APPLY가 차례로 통과하고, 구조(함수·권한·칸·제약·색인·트리거·정책·RLS)가 이름순으로 만든 DB와 같다", async () => {
    const d = await mainDb();
    await upTo(d, 4);
    for (const f of AFTER) await d.exec(rd(`supabase/migrations/${f}`));
    const ref = await nameOrderDb();
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    // 1번은 보관함도 만든다(이름순 DB에는 없음)
    expect((await d.query("select public, file_size_limit, type from storage.buckets where id = 'wba-images'")).rows).toEqual([{ public: true, file_size_limit: 10485760, type: "STANDARD" }]);
    await d.close();
  });

  it("1·2 기존 준비물: 1 PRECHECK·POSTCHECK 통과, 2 PRECHECK before → after(applied_ok)", async () => {
    const d = await mainDb();
    expect(await fails(d, ops(OPS[0]!, "PRECHECK.sql"))).toBeNull();
    await upTo(d, 1);
    expect(await fails(d, ops(OPS[0]!, "POSTCHECK.sql"))).toBeNull();
    expect(await lastRow(d, ops(OPS[1]!, "PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    await d.exec(ops(OPS[1]!, "APPLY.sql"));
    expect(await lastRow(d, ops(OPS[1]!, "PRECHECK.sql"))).toMatchObject({ state: "after", applied_ok: true });
    await d.close();
  });
});

describe("APPLY는 migration 바이트 그대로", () => {
  it("3·4 APPLY 가운데 = migration, CR 0, 다섯 파일 모두 있음", () => {
    for (const [i, dir] of [[2, OPS[2]!], [3, OPS[3]!]] as const) {
      const apply = ops(dir, "APPLY.sql");
      expect(apply.slice(apply.indexOf("begin;\n") + 7, apply.lastIndexOf("commit;\n"))).toBe(rd(`supabase/migrations/${NEW[i]}`));
      for (const f of ["APPLY.sql", "PRECHECK.sql", "POSTCHECK.sql", "ROLLBACK.sql", "README.md"]) expect(ops(dir, f).includes("\r"), `${dir}/${f}`).toBe(false);
    }
  });
});

describe("3 공통 원문 왕복(기존 자료 있는 운영 모양)", () => {
  it("before → APPLY → POSTCHECK ok·버전 채움 → 다시 APPLY 멈춤 → ROLLBACK → 구조·자료 그대로 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await mainDb();
    await upTo(d, 2);
    await seed(d);
    const s0 = await snap(d);
    const d0 = await data(d);
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, items: 2, targets: 2 });
    expect(await fails(d, ops(OPS[2]!, "APPLY.sql"))).toBeNull();
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, client_exec: 0 });
    expect(await lastRow(d, ops(OPS[2]!, "POSTCHECK.sql"))).toMatchObject({
      ok: true, new_tables: 3, rls_on: 3, table_priv_any: 0, client_exec: 0, service_exec: 12, service_exec_internal: 0,
      items: 2, items_without_version: 0, items_with_origin: 0, rollback_blockers: 0, versions_lost_on_rollback: 0,
    });
    expect(await data(d)).toBe(d0); // 기존 원문·초안·사진·감사 그대로
    expect((await d.query("select count(*)::int n from public.publish_hub_targets where source_version is null and preview_source_hash is null")).rows[0]).toEqual({ n: 2 });

    const s1 = await snap(d);
    expect(await fails(d, ops(OPS[2]!, "APPLY.sql"))).toContain("이미 있습니다");
    expect(await snap(d)).toBe(s1);

    // 옛 앱 경로로 한 번 더 고치면 버전 행이 늘고(되돌리면 사라질 옛 판 1), 되돌리기는 막지 않는다
    const items = (await d.query("select id, version from public.publish_hub_items where title like '사진 없는%'")).rows as J[];
    expect((await svc(d, "publish_hub_save_item", [ADMIN, items[0]!.id, items[0]!.version, "사진 없는 글(고침)", "<p>글</p>", "요약", [], "[]", null, null])).ok).toBe(true);
    expect(await lastRow(d, ops(OPS[2]!, "POSTCHECK.sql"))).toMatchObject({ ok: true, versions_lost_on_rollback: 1, rollback_blockers: 0 });
    const d1 = await data(d);

    expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await data(d)).toBe(d1); // 고친 지금 내용은 남는다
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql"))).toContain("적용된 상태가 아닙니다");
    expect(await snap(d)).toBe(s0);
    expect(await fails(d, ops(OPS[2]!, "APPLY.sql"))).toBeNull();
    expect(await lastRow(d, ops(OPS[2]!, "POSTCHECK.sql"))).toMatchObject({ ok: true, items_without_version: 0 });
    await d.close();
  });

  it("되돌리기를 막는 자료(키트 글 연결·보관 미리보기·키트 출처 원문)가 있으면 멈춤, 아무것도 안 바뀜", async () => {
    const d = await mainDb();
    await upTo(d, 3);
    await seed(d);
    const row = (await d.query("select id, version from public.publish_hub_items order by created_at limit 1")).rows[0] as J;
    const tg = (await d.query("select id from public.publish_hub_targets limit 1")).rows[0] as J;
    const cases = [
      `insert into public.publish_hub_kit_links (item_id, channel, kit_post_id, source_version, owner_user_id, request_key, direction) values ('${row.id}', 'threads', 'p1', ${row.version}, '${ADMIN}', gen_random_uuid(), 'captured')`,
      `insert into public.publish_hub_target_revisions (target_id, revision, preview, created_by) values ('${tg.id}', 1, '{}', '${ADMIN}')`,
      `update public.publish_hub_items set origin_channel = 'threads', origin_ref = 'p9' where id = '${row.id}'`,
    ];
    for (const c of cases) {
      await d.exec("begin");
      await d.exec(c);
      await d.exec("commit");
      const s = await snap(d);
      const dd = await data(d);
      expect((await lastRow(d, ops(OPS[2]!, "POSTCHECK.sql"))).rollback_blockers).toBe(1);
      expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql")), c).toContain("남아 있습니다");
      expect(await snap(d)).toBe(s);
      expect(await data(d)).toBe(dd);
      // 다음 경우를 위해 치움(보관 기록은 보호 트리거를 잠시 끄고)
      await d.exec(`alter table public.publish_hub_target_revisions disable trigger user; delete from public.publish_hub_kit_links; delete from public.publish_hub_target_revisions;
        alter table public.publish_hub_target_revisions enable trigger user; update public.publish_hub_items set origin_channel = 'hub', origin_ref = null;`);
    }
    expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql"))).toBeNull();
    await d.close();
  });
});

describe("4 블로그 사진·인계 왕복", () => {
  it("before → APPLY → POSTCHECK ok → 다시 APPLY 멈춤 → 3 ROLLBACK은 4가 있어 멈춤 → 4 ROLLBACK → 같음 → 3 ROLLBACK 통과", async () => {
    const d = await mainDb();
    await upTo(d, 3);
    await seed(d);
    const s0 = await snap(d);
    const d0 = await data(d);
    expect(await lastRow(d, ops(OPS[3]!, "PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops(OPS[3]!, "APPLY.sql"))).toBeNull();
    expect(await lastRow(d, ops(OPS[3]!, "PRECHECK.sql"))).toMatchObject({ state: "after", applied_ok: true, client_exec: 0 });
    expect(await lastRow(d, ops(OPS[3]!, "POSTCHECK.sql"))).toMatchObject({ ok: true, rls_on: 2, table_priv_any: 0, service_exec: 6, service_exec_internal: 0, rollback_blockers: 0 });
    // 3번 준비물은 4번 뒤에도 after·ok
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "after", applied_ok: true });
    expect((await lastRow(d, ops(OPS[2]!, "POSTCHECK.sql"))).ok).toBe(true);
    expect(await data(d)).toBe(d0);
    const s1 = await snap(d);
    expect(await fails(d, ops(OPS[3]!, "APPLY.sql"))).toContain("이미 있습니다");
    expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql"))).toContain("4번)를 먼저");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops(OPS[3]!, "ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await data(d)).toBe(d0);
    expect(await fails(d, ops(OPS[3]!, "ROLLBACK.sql"))).toContain("적용된 상태가 아닙니다");
    expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql"))).toBeNull();
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "before" });
    await d.close();
  });

  it("사진 사본 등록·인계 묶음이 있으면 ROLLBACK 멈춤, 아무것도 안 바뀜", async () => {
    const d = await mainDb();
    await upTo(d, 4);
    await seed(d);
    const tg = (await d.query("select id, version from public.publish_hub_targets limit 1")).rows[0] as J;
    const cases = [
      `insert into public.publish_hub_kit_copies (bucket, path, owner_user_id, purpose, source_path, sha256, size) values ('blog-post-images', 'hub-copy/${ADMIN}/${"a".repeat(32)}.jpg', '${ADMIN}', 'blog', '${P(1)}', '${"b".repeat(64)}', 10)`,
      `insert into public.publish_hub_handoffs (target_id, title, html, package_hash, target_version) values ('${tg.id}', '제목', '<p>글</p>', '${"c".repeat(64)}', ${tg.version})`,
    ];
    for (const c of cases) {
      await d.exec(c);
      const s = await snap(d);
      expect((await lastRow(d, ops(OPS[3]!, "POSTCHECK.sql"))).rollback_blockers).toBe(1);
      expect(await fails(d, ops(OPS[3]!, "ROLLBACK.sql")), c).toContain("남아 있습니다");
      expect(await snap(d)).toBe(s);
      await d.exec(`alter table public.publish_hub_kit_copies disable trigger user; delete from public.publish_hub_kit_copies; alter table public.publish_hub_kit_copies enable trigger user; delete from public.publish_hub_handoffs;`);
    }
    await d.close();
  });
});

describe("부분·중복·실패 차단", () => {
  it("앞 묶음 없이 APPLY하면 멈추고 아무것도 안 바뀜(3은 2 없이, 4는 3 없이)", async () => {
    const d = await mainDb();
    await upTo(d, 1);
    let s = await snap(d);
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "unknown", ok_to_apply: false });
    expect(await fails(d, ops(OPS[2]!, "APPLY.sql"))).toContain("안전장치");
    expect(await snap(d)).toBe(s);
    await d.exec(ops(OPS[1]!, "APPLY.sql"));
    s = await snap(d);
    expect(await lastRow(d, ops(OPS[3]!, "PRECHECK.sql"))).toMatchObject({ ok_to_apply: false });
    expect(await fails(d, ops(OPS[3]!, "APPLY.sql"))).toContain("공통 원문");
    expect(await snap(d)).toBe(s);
    await d.close();
  });

  it("일부만 있는 상태는 partial로 보이고 APPLY 멈춤, 바꿀 함수 본문이 다르면 멈춤", async () => {
    const d = await mainDb();
    await upTo(d, 2);
    await d.exec("create table public.publish_hub_kit_links (id uuid)");
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false, applied_ok: false });
    let s = await snap(d);
    expect(await fails(d, ops(OPS[2]!, "APPLY.sql"))).toContain("이미 있습니다");
    expect(await snap(d)).toBe(s);
    await d.exec("drop table public.publish_hub_kit_links");
    await d.exec(`create or replace function public.publish_hub_item_json(i public.publish_hub_items) returns jsonb language sql stable set search_path = '' as $$ select '{}'::jsonb $$;`);
    s = await snap(d);
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "unknown", ok_to_apply: false });
    expect(await fails(d, ops(OPS[2]!, "APPLY.sql"))).toContain("예상한 판이 아닙니다");
    expect(await snap(d)).toBe(s);
    await d.close();
  });

  it("APPLY 끝 commit 직전에 실패를 끼우면 전부 되돌아감(3·4)", async () => {
    const d = await mainDb();
    await upTo(d, 2);
    await seed(d);
    for (const i of [2, 3]) {
      const s = await snap(d);
      const dd = await data(d);
      const apply = ops(OPS[i]!, "APPLY.sql");
      const at = apply.lastIndexOf("commit;\n");
      expect(at).toBeGreaterThan(1000);
      expect(await fails(d, apply.slice(0, at) + "select 1 / 0;\n" + apply.slice(at))).toContain("division by zero");
      expect(await snap(d)).toBe(s);
      expect(await data(d)).toBe(dd);
      expect((await lastRow(d, ops(OPS[i]!, "PRECHECK.sql"))).state).toBe("before");
      await d.exec(apply);
    }
    expect((await lastRow(d, ops(OPS[3]!, "POSTCHECK.sql"))).ok).toBe(true);
    await d.close();
  });

  it("운영 함수 본문이 CRLF여도 같은 지문(허브·사진 정리 migration을 CRLF로 넣은 운영)", async () => {
    const d = await mainDb(["20261209220000_publish_hub.sql", "20261210130000_publish_hub_image_cleanup.sql"]);
    await upTo(d, 2);
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    await d.exec(ops(OPS[2]!, "APPLY.sql"));
    await d.exec(ops(OPS[3]!, "APPLY.sql"));
    expect((await lastRow(d, ops(OPS[3]!, "POSTCHECK.sql"))).ok).toBe(true);
    expect(await fails(d, ops(OPS[3]!, "ROLLBACK.sql"))).toBeNull();
    expect(await fails(d, ops(OPS[2]!, "ROLLBACK.sql"))).toBeNull();
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    await d.close();
  });
});

describe("1·2 기존 준비물 되돌리기 순서와 운영 storage", () => {
  const dashboardDeleteBucket = (d: Db) =>
    d.exec("set storage.allow_delete_query = 'true'; delete from storage.buckets where id = 'wba-images'; reset storage.allow_delete_query;");

  it("3이 남아 있으면 2·1 ROLLBACK 멈춤(아무것도 안 바뀜), 3 PRECHECK는 2가 없으면 적용 상태로 보지 않음", async () => {
    const d = await mainDb();
    await upTo(d, 3);
    const s = await snap(d);
    expect(await fails(d, ops(OPS[1]!, "ROLLBACK.sql"))).toContain("공통 원문");
    expect(await fails(d, ops(OPS[0]!, "ROLLBACK.sql"))).toContain("공통 원문");
    expect(await snap(d)).toBe(s);
    // 순서를 어겨 2가 빠진 모양을 억지로 만들면(안전장치 표 지움) 3 점검은 after가 아니다
    await d.exec("drop table public.publish_hub_image_cleanup_quota");
    expect(await lastRow(d, ops(OPS[2]!, "PRECHECK.sql"))).toMatchObject({ applied_ok: false });
    expect(await lastRow(d, ops(OPS[2]!, "POSTCHECK.sql"))).toMatchObject({ ok: false, guards_r2: 1 });
    await d.close();
  });

  it("1 ROLLBACK: 직접 삭제 막기에 걸리면 전체 취소, 대시보드에서 빈 보관함을 지운 뒤 다시 실행하면 끝남", async () => {
    const d = await mainDb();
    await upTo(d, 1);
    const s = await snap(d);
    expect(await fails(d, ops(OPS[0]!, "ROLLBACK.sql"))).toContain("Direct deletion");
    expect(await snap(d)).toBe(s);
    expect((await d.query("select count(*)::int n from storage.buckets where id = 'wba-images'")).rows[0]).toEqual({ n: 1 });
    await dashboardDeleteBucket(d);
    expect(await fails(d, ops(OPS[0]!, "ROLLBACK.sql"))).toBeNull();
    expect((await d.query("select to_regclass('public.wba_posts') is null gone")).rows[0]).toEqual({ gone: true });
    await d.close();
  });

  it("4 → 3 → 2 → 1 거꾸로 모두 되돌리면 운영 main 상태와 구조·자료가 같다", async () => {
    const d = await mainDb();
    await seed(d);
    const s0 = await snap(d);
    const d0 = await data(d);
    await upTo(d, 4);
    for (const i of [3, 2, 1]) expect(await fails(d, ops(OPS[i]!, "ROLLBACK.sql")), OPS[i]).toBeNull();
    await dashboardDeleteBucket(d);
    expect(await fails(d, ops(OPS[0]!, "ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await data(d)).toBe(d0);
    await d.close();
  });

  it("티스토리 확장(4 다음 migration)이 남아 있으면 4 ROLLBACK 멈춤(아무것도 안 바뀜), 티스토리를 지운 뒤에는 통과", async () => {
    const d = await mainDb();
    await upTo(d, 4);
    for (const f of AFTER) await d.exec(rd(`supabase/migrations/${f}`));
    const s = await snap(d);
    expect(await fails(d, ops(OPS[3]!, "ROLLBACK.sql"))).toContain("티스토리 확장");
    expect(await snap(d)).toBe(s);
    expect((await d.query("select to_regclass('public.publish_hub_handoffs') is not null kept")).rows[0]).toEqual({ kept: true });
    await d.exec(`drop function public.tistory_extension_web(uuid, text, jsonb);
      drop function public.tistory_extension_request(text, text, uuid, jsonb);
      drop table public.tistory_extension_jobs;
      drop table public.tistory_extension_connections;`);
    expect(await fails(d, ops(OPS[3]!, "ROLLBACK.sql"))).toBeNull();
    await d.close();
  });
});
