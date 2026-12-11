/**
 * 허브 사진 정리(20261210130000_publish_hub_image_cleanup.sql) — 실제 DB(pglite) 시험. 가짜 자료만.
 * 시험용 DB에는 storage가 없어, 운영 표와 같은 칸(created_at 포함)을 가진 작은 대역을 만든다.
 * 1 쓰는 사진은 후보가 아님(원문·보관 원문·워드프레스/인스타 images·쓰레드 image) 2 7일 유예 3 다른 버킷·다른 이름 제외
 * 4 지우기 직전 다시 확인 5 저장 때 없는 새 사진 거절(이미 쓰는 경로·storage 없음은 통과) 6 모드 설정은 관리자만·판 번호
 * 7 실행 기록 숫자만 8 권한 9 운영 준비물 왕복
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261210130000_publish_hub_image_cleanup.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "publish-hub-image-cleanup", n), "utf8");
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000c1a1",
  OTHER: "00000000-0000-4000-8000-00000000c1b1", // 승인 회원(관리자 아님)
} as const;
const DAY = 86400;
const WEEK = 7 * DAY;
type J = Record<string, unknown>;
const P = (n: number, ext = "jpg") => `hub/${n.toString(16).padStart(32, "0")}.${ext}`;

const STANDIN = `
create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text,
  metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
insert into storage.buckets (id, name) values ('publish-hub', 'publish-hub'), ('library', 'library');
`;

let db: Db;
async function svc(fn: string, params: unknown[], role = "service_role"): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
async function candidates(age = WEEK, limit = 100): Promise<{ name: string; bytes: number }[]> {
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query("select name, bytes from public.publish_hub_image_cleanup_candidates($1, $2)", [age, limit]);
    await db.exec("commit");
    return r.rows.map((x) => ({ name: String((x as J).name), bytes: Number((x as J).bytes) }));
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
/** 보관함에 사진 넣기(나이 days일, 크기 bytes). */
const putObj = (name: string, days: number, bytes = 1000, bucket = "publish-hub") =>
  exec(db, `insert into storage.objects (bucket_id, name, metadata, created_at) values ($1, $2, jsonb_build_object('size', $3::text), now() - make_interval(days => $4))`, [bucket, name, bytes, days]);
const saveItem = (images: unknown[], id: string | null = null, version: number | null = null) =>
  svc("publish_hub_save_item", [U.ADMIN, id, version, "원더풀 1일차", "<p>본문</p>", "", ["여행"], JSON.stringify(images), images.length ? 0 : null, null]) as Promise<J>;
const saveTarget = (itemId: string, platform: string, preview: unknown, version: number | null = null) =>
  svc("publish_hub_save_target", [U.ADMIN, itemId, platform, JSON.stringify(preview), version]) as Promise<J>;
const itemOf = (r: J) => r.item as J;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.OTHER}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id = '${U.OTHER}';
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("storage가 없는 환경", () => {
  it("저장 때 사진 확인을 건너뜀(시험용 DB·보관함 적용 전), 후보는 0줄", async () => {
    const r = await saveItem([{ path: P(9001), alt: "a" }]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await candidates()).toEqual([]);
    expect(await svc("publish_hub_image_cleanup_mode", [])).toBe("count");
  });
});

describe("정리 후보와 다시 확인", () => {
  beforeAll(async () => {
    await exec(db, STANDIN);
  });

  it("쓰는 사진은 후보가 아님: 원문·보관 원문·워드프레스와 인스타 images·쓰레드 image, 7일 안·다른 버킷·다른 이름도 제외", async () => {
    // 쓰는 사진들(모두 8일 지남)
    for (const n of [1, 2, 3, 4, 5, 6]) await putObj(P(n), 8);
    const it1 = itemOf(await saveItem([{ path: P(1) }]));
    const it2 = itemOf(await saveItem([{ path: P(2) }]));
    expect((await svc("publish_hub_archive_item", [U.ADMIN, it2.id, it2.version])) as J).toMatchObject({ ok: true });
    const it3 = itemOf(await saveItem([]));
    expect((await saveTarget(it3.id as string, "wordpress", { title: "t", content_html: "<p>x</p>", excerpt: "", tags: [], images: [{ path: P(3) }], featured_index: 0 })).ok).toBe(true);
    expect((await saveTarget(it3.id as string, "instagram", { caption: "c", images: [{ path: P(4) }, { path: P(5) }] })).ok).toBe(true);
    expect((await saveTarget(it1.id as string, "threads", { text: "t", image: { path: P(6) } })).ok).toBe(true);
    // 안 쓰는 사진들
    await putObj(P(100), 8, 2048); // 후보
    await putObj(P(101, "png"), 30, 4096); // 후보(더 오래됨 → 먼저)
    await putObj(P(102), 6); // 7일 안
    await putObj(P(103), 8, 1000, "library"); // 다른 버킷
    await putObj("hub/not-a-hub-name.jpg", 8); // 서버가 만든 모양이 아님
    await putObj(`other/${"0".repeat(32)}.jpg`, 8);
    const c = await candidates();
    expect(c).toEqual([
      { name: P(101, "png"), bytes: 4096 },
      { name: P(100), bytes: 2048 },
    ]);
    expect((await candidates(WEEK, 1)).map((x) => x.name)).toEqual([P(101, "png")]);
    // 나이를 1일로 줄이면 6일짜리도 후보, 1일 미만·개수 범위 밖은 거절
    expect((await candidates(DAY)).map((x) => x.name)).toContain(P(102));
    await expect(candidates(DAY - 1)).rejects.toThrow(/1일/);
    await expect(candidates(WEEK, 0)).rejects.toThrow(/1~1000/);
    await expect(candidates(WEEK, 1001)).rejects.toThrow(/1~1000/);
  });

  it("원문에서 사진을 빼면 다음부터 후보, 미리보기에만 남아 있으면 아직 아님", async () => {
    await putObj(P(200), 9);
    await putObj(P(201), 9);
    const it = itemOf(await saveItem([{ path: P(200) }, { path: P(201) }]));
    expect((await saveTarget(it.id as string, "instagram", { caption: "c", images: [{ path: P(201) }] })).ok).toBe(true);
    const names = async () => (await candidates()).map((x) => x.name);
    expect(await names()).not.toContain(P(200));
    const up = itemOf(await saveItem([], it.id as string, it.version as number));
    expect(up.images).toEqual([]);
    expect(await names()).toContain(P(200));
    expect(await names()).not.toContain(P(201)); // 인스타 미리보기가 아직 씀
  });

  it("지우기 직전 다시 확인: 쓰는 경로·hub 모양이 아닌 경로·겹친 경로를 빼고, 고른 경로는 지우는 중 표시라 그 뒤 저장은 거절(안전장치 migration)", async () => {
    await putObj(P(300), 10);
    await putObj(P(301), 10);
    await putObj(P(302), 10);
    expect((await saveItem([{ path: P(302) }])).ok).toBe(true);
    expect(await svc("publish_hub_image_still_unused", [[P(300), P(301), P(300), P(302), "hub/x.jpg", "../etc"]])).toEqual([P(300), P(301)].sort());
    const r = await saveItem([{ path: P(301) }]);
    expect(r).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(String(r.message)).toContain("사진이 정리되어");
    expect(await svc("publish_hub_image_still_unused", [[]])).toEqual([]);
    expect(await svc("publish_hub_image_still_unused", [null])).toEqual([]);
  });
});

describe("저장 때 없는 새 사진 거절", () => {
  it("원문: 보관함에 없는 새 경로는 거절(바뀐 것 없음), 있는 경로는 통과, 이미 어디선가 쓰는 경로는 보관함에 없어도 통과", async () => {
    const before = Number((await one("select count(*)::int n from public.publish_hub_items")).n);
    const r = await saveItem([{ path: P(400) }]);
    expect(r).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(String(r.message)).toContain("사진이 정리되어");
    expect(Number((await one("select count(*)::int n from public.publish_hub_items")).n)).toBe(before);
    await putObj(P(400), 0);
    const ok = itemOf(await saveItem([{ path: P(400) }]));
    // 예전 자료처럼 보관함에 없는 경로를 이미 쓰고 있으면(직접 넣은 줄) 그 경로로 다른 원문을 저장해도 막지 않음
    await exec(db, `insert into public.publish_hub_items (title, body_html, images, created_by, updated_by) values ('예전', '', $1::jsonb, $2, $2)`, [JSON.stringify([{ path: P(401) }]), U.ADMIN]);
    expect((await saveItem([{ path: P(401) }])).ok).toBe(true);
    // 자기 원문을 고쳐 저장할 때 이미 가진 사진은 다시 묻지 않음(보관함에서 사라졌어도)
    await exec(db, "delete from storage.objects where name = $1", [P(400)]);
    const again = await saveItem([{ path: P(400) }], ok.id as string, ok.version as number);
    expect(again.ok, JSON.stringify(again)).toBe(true);
  });

  it("미리보기: 쓰레드 image·인스타 images에 보관함에 없는 새 경로를 넣으면 거절, 원문 사진을 옮겨 쓰면 통과", async () => {
    await putObj(P(500), 0);
    const it = itemOf(await saveItem([{ path: P(500) }]));
    expect((await saveTarget(it.id as string, "threads", { text: "t", image: { path: P(501) } }))).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect((await saveTarget(it.id as string, "instagram", { caption: "c", images: [{ path: P(500) }, { path: P(502) }] }))).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(Number((await one("select count(*)::int n from public.publish_hub_targets where item_id = $1", [it.id])).n)).toBe(0);
    expect((await saveTarget(it.id as string, "threads", { text: "t", image: { path: P(500) } })).ok).toBe(true);
    // 사진 칸이 없는 네이버 미리보기는 그대로
    expect((await saveTarget(it.id as string, "naver_blog", { title: "t", content_html: "<p>x</p>", tags: [] })).ok).toBe(true);
  });
});

describe("모드 설정·실행 기록·권한", () => {
  it("기본 count, 관리자만 바꿈(판 번호·모르는 값 거절), 감사 기록, 관리자 보기에 마지막 실행", async () => {
    expect(await svc("publish_hub_image_cleanup_mode", [])).toBe("count");
    const g = (await svc("publish_hub_get_image_cleanup", [U.ADMIN])) as J;
    expect(g).toMatchObject({ ok: true, mode: "count", version: 1, last_run: null });
    await expect(svc("publish_hub_set_image_cleanup_mode", [U.OTHER, "delete", 1])).rejects.toThrow();
    expect(await svc("publish_hub_set_image_cleanup_mode", [U.ADMIN, "erase", 1])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await svc("publish_hub_set_image_cleanup_mode", [U.ADMIN, "delete", 9])).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await svc("publish_hub_image_cleanup_mode", [])).toBe("count");
    expect(await svc("publish_hub_set_image_cleanup_mode", [U.ADMIN, "off", 1])).toMatchObject({ ok: true, mode: "off", version: 2 });
    expect(await svc("publish_hub_image_cleanup_mode", [])).toBe("off");
    expect((await one("select count(*)::int n from public.audit_events where action = 'publish_hub.image_cleanup_mode' and actor_id = $1", [U.ADMIN])).n).toBe(1);
    expect(await svc("publish_hub_set_image_cleanup_mode", [U.ADMIN, "count", 2])).toMatchObject({ ok: true, mode: "count", version: 3 });
  });

  it("실행 기록은 숫자만 한 줄, 맞지 않는 값은 거절, 관리자 보기에 마지막 줄", async () => {
    expect(await svc("publish_hub_record_image_cleanup", ["count", 3, 0, 0, 6144])).toBe(true);
    expect(await svc("publish_hub_record_image_cleanup", ["delete", 3, 2, 1, 4096])).toBe(true);
    for (const bad of [
      ["off", 0, 0, 0, 0],
      ["count", 3, 1, 0, 0],
      ["delete", 1, 1, 1, 0],
      ["delete", -1, 0, 0, 0],
      ["delete", 1, 0, 0, -5],
      [null, 0, 0, 0, 0],
    ]) {
      await expect(svc("publish_hub_record_image_cleanup", bad), JSON.stringify(bad)).rejects.toThrow();
    }
    const rows = (await run(db, null, null, "select actor_id, actor_kind, target_id, detail from public.audit_events where action = 'publish_hub.images_cleanup' order by id")).rows as J[];
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ actor_id: null, actor_kind: "system", target_id: "daily", detail: { mode: "delete", candidates: 3, deleted: 2, failed: 1, bytes: 4096 } });
    const g = (await svc("publish_hub_get_image_cleanup", [U.ADMIN])) as J;
    expect(g.last_run).toMatchObject({ mode: "delete", deleted: 2, failed: 1 });
  });

  it("권한: 공개 함수 6개는 service_role만, 회원·anon은 실행 불가, 내부 함수 4개는 service_role도 불가, 설정 표 직접 읽기 불가", async () => {
    const pub = ["publish_hub_image_cleanup_candidates(integer, integer)", "publish_hub_image_still_unused(text[])", "publish_hub_image_cleanup_mode()", "publish_hub_set_image_cleanup_mode(uuid, text, integer)", "publish_hub_get_image_cleanup(uuid)", "publish_hub_record_image_cleanup(text, integer, integer, integer, bigint)"];
    const helpers = ["publish_hub_image_paths(jsonb)", "publish_hub_image_in_use(text)", "publish_hub_image_stored(text[])", "publish_hub_new_image_missing(jsonb)"];
    const priv = async (role: string, f: string) => (await one(`select has_function_privilege('${role}', 'public.${f}', 'execute') x`)).x;
    for (const f of pub) {
      expect(await priv("service_role", f), f).toBe(true);
      expect(await priv("anon", f), f).toBe(false);
      expect(await priv("authenticated", f), f).toBe(false);
    }
    for (const f of helpers) for (const r of ["service_role", "anon", "authenticated"]) expect(await priv(r, f), `${r} ${f}`).toBe(false);
    for (const r of ["anon", "authenticated", "service_role"] as const) {
      const res = await run(db, r, U.ADMIN, "select * from public.publish_hub_image_cleanup");
      expect(res.ok, r).toBe(false);
      expect(res.code, r).toBe("42501");
    }
    await expect(svc("publish_hub_image_cleanup_mode", [], "authenticated")).rejects.toThrow();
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
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public' and co.contype <> 'n'
union all select 'rel', c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'i')
order by 1, 2, 3`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${(r as J).k} ${(r as J).v} ${(r as J).x}`).join("\n");
const pre = async (d: Db) => {
  const r = (await d.exec(ops("PRECHECK.sql"))) as { rows: J[] }[];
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

describe("사진 정리 migration 멈춤 조건과 운영 준비물 왕복", () => {
  it("APPLY 가운데는 migration 바이트 그대로", () => {
    const apply = ops("APPLY.sql");
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    expect(apply.slice(apply.indexOf("begin;\n") + 7, apply.lastIndexOf("commit;\n"))).toBe(mig);
  });

  it("PRECHECK before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음(저장 함수 본문까지) → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, new_objects: 0 });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, new_objects: 11, client_exec: 0, service_exec: 6 });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("이미 적용");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("ROLLBACK 멈춤");
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("저장 함수가 운영 판과 다르면(다른 손이 바꿈) APPLY 멈춤·아무것도 안 바뀜, CRLF로 들어간 운영 함수는 같은 지문으로 통과", async () => {
    const d = await dbUpTo(false);
    await d.exec(`create or replace function public.publish_hub_save_target(p_actor_id uuid, p_item_id uuid, p_platform text, p_preview jsonb, p_expected_version integer)
      returns jsonb language plpgsql security definer set search_path = '' as $$ begin return '{}'::jsonb; end $$;`);
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("운영 판과 다릅니다");
    expect(await snap(d)).toBe(s0);
    expect((await pre(d)).state).toBe("unknown");
    await d.close();
    // CRLF 판: 허브 migration 본문을 CRLF로 바꿔 넣은 DB
    const c = await emptyDb();
    await c.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
    for (const f of migrationFiles()) {
      const name = basename(f);
      if (name >= MIG_NAME) continue;
      const sql = readFileSync(f, "utf8");
      await c.exec(name.startsWith("20261209220000") ? sql.replace(/\n/g, "\r\n") : sql);
    }
    expect((await pre(c)).ok_to_apply).toBe(true);
    expect(await fails(c, ops("APPLY.sql"))).toBeNull();
    expect((await pre(c)).applied_ok).toBe(true);
    await c.close();
  });

  it("허브 표가 없으면 멈춤", async () => {
    const d = await emptyDb();
    await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
    expect(await fails(d, ops("APPLY.sql"))).toContain("허브 표가 없습니다");
    await d.close();
  });
});
