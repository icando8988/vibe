/**
 * 허브 사진 정리 안전장치 3건(20261210150000). 가짜 자료만.
 * 1. 하루(UTC) 몫 원자적 예약(R2, 겹친 실행·실패·다시 시도) 2. 다시 확인 배타 잠금·지우는 중 표시·저장 공유 잠금 3. 세기 모드 전체 수(상한 없음)
 * + 권한, 운영 준비물 왕복(PRECHECK·APPLY·ROLLBACK), 멈춤 조건.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const BASE_MIG = "20261210130000_publish_hub_image_cleanup.sql";
const MIG_NAME = "20261210150000_publish_hub_image_cleanup_guards.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "publish-hub-image-cleanup-guards", n), "utf8");
const ADMIN = "00000000-0000-4000-8000-00000000c1a1";
const DAY = 86400;
const WEEK = 7 * DAY;
type J = Record<string, unknown>;
const P = (n: number) => `hub/${n.toString(16).padStart(32, "0")}.jpg`;
const STANDIN = `
create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text,
  metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
insert into storage.buckets (id, name) values ('publish-hub', 'publish-hub'), ('library', 'library');
`;

let db: Db;
async function svcRows(sql: string, params: unknown[] = [], role = "service_role"): Promise<J[]> {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    const r = await db.query(sql, params);
    await db.exec("commit");
    return r.rows as J[];
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const svc = async (fn: string, params: unknown[], role = "service_role") =>
  (await svcRows(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(", ")}) r`, params, role))[0]!.r;
const one = async (sql: string, params: unknown[] = []) => ((await run(db, null, null, sql, params)).rows[0] ?? {}) as J;
const putObj = (name: string, days: number, bytes = 1000, bucket = "publish-hub") =>
  exec(db, `insert into storage.objects (bucket_id, name, metadata, created_at) values ($1, $2, jsonb_build_object('size', $3::text), now() - make_interval(days => $4))`, [bucket, name, bytes, days]);
const saveItem = (images: unknown[]) =>
  svc("publish_hub_save_item", [ADMIN, null, null, "원더풀 1일차", "<p>본문</p>", "", ["여행"], JSON.stringify(images), images.length ? 0 : null, null]) as Promise<J>;
const totals = async (age = WEEK) => {
  const r = (await svcRows("select candidates, bytes from public.publish_hub_image_cleanup_totals($1)", [age]))[0]!;
  return { candidates: Number(r.candidates), bytes: Number(r.bytes) };
};

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now());
     update public.profiles set approval_status = 'approved' where id = '${ADMIN}';
     insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin');`,
  );
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("storage가 없는 환경", () => {
  it("전체 수는 0, 0, 나이 1일 미만·빈 값은 거절", async () => {
    expect(await totals()).toEqual({ candidates: 0, bytes: 0 });
    for (const bad of [DAY - 1, 0, null]) await expect(totals(bad as number), String(bad)).rejects.toThrow();
  });
});

describe("안전장치", () => {
  beforeAll(async () => {
    await exec(db, STANDIN);
  });

  it("3. 전체 수: 500 넘어도 상한 없이 셈, 7일 안·쓰는 사진·다른 버킷·다른 이름 모양은 뺌, 후보 함수와 같은 수", async () => {
    await exec(
      db,
      `insert into storage.objects (bucket_id, name, metadata, created_at)
       select 'publish-hub', 'hub/' || lpad(to_hex(10000 + g), 32, '0') || '.jpg', jsonb_build_object('size', '10'), now() - interval '8 days' from generate_series(1, 620) g`,
    );
    await putObj(P(5001), 3); // 7일 안
    await putObj(P(5002), 9, 1000, "library"); // 다른 버킷
    await putObj("hub/not-a-hash.jpg", 9); // 다른 이름
    await putObj(P(5003), 9, 777);
    expect((await saveItem([{ path: P(5003) }])).ok).toBe(true); // 쓰는 사진
    expect(await totals()).toEqual({ candidates: 620, bytes: 6200 });
    const cand = await svcRows("select count(*)::int n, sum(bytes)::bigint b from public.publish_hub_image_cleanup_candidates($1, $2)", [WEEK, 1000]);
    expect(Number(cand[0]!.n)).toBe(620);
    expect(Number(cand[0]!.b)).toBe(6200);
  });

  it("2. 다시 확인은 배타 잠금, 저장 확인은 공유 잠금(같은 키 4242·1), 둘 다 트랜잭션 끝까지 쥠", async () => {
    const locks = async (sql: string) => {
      await db.exec("begin");
      try {
        await db.query(sql);
        const r = await db.query("select mode from pg_locks where locktype = 'advisory' and classid = 4242 and objid = 1 and pid = pg_backend_pid()");
        return (r.rows as J[]).map((x) => x.mode);
      } finally {
        await db.exec("rollback");
      }
    };
    expect(await locks(`select public.publish_hub_image_still_unused(array['${P(6000)}'])`)).toEqual(["ExclusiveLock"]);
    expect(await locks(`select public.publish_hub_new_image_missing('[{"path":"${P(6001)}"}]'::jsonb)`)).toEqual(["ShareLock"]);
    expect(await one("select count(*)::int n from pg_locks where locktype = 'advisory' and classid = 4242")).toEqual({ n: 0 });
  });

  it("2. 지우는 중 표시: 다시 확인이 고른 경로만 표시, 표시된 경로는 보관함에 있어도 새로 저장 거절, 표시 안 된 경로는 통과", async () => {
    await putObj(P(7001), 10);
    await putObj(P(7002), 10);
    expect(await svc("publish_hub_image_still_unused", [[P(7001)]])).toEqual([P(7001)]);
    const marked = (await run(db, null, null, "select name from public.publish_hub_image_deleting where name in ($1, $2)", [P(7001), P(7002)])).rows as J[];
    expect(marked.map((x) => x.name)).toEqual([P(7001)]);
    const r = await saveItem([{ path: P(7001) }]);
    expect(r).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect((await saveItem([{ path: P(7002) }])).ok).toBe(true);
  });

  it("2. 하루 지난 표시는 다음 다시 확인 때 지움, 같은 경로를 다시 고르면 표시 시각만 새로", async () => {
    await exec(db, "insert into public.publish_hub_image_deleting (name, marked_at) values ($1, now() - interval '2 days'), ($2, now() - interval '2 days')", [P(7101), P(7102)]);
    await putObj(P(7102), 10);
    expect(await svc("publish_hub_image_still_unused", [[P(7102)]])).toEqual([P(7102)]);
    const rows = (await run(db, null, null, "select name, marked_at > now() - interval '1 hour' fresh from public.publish_hub_image_deleting where name in ($1, $2)", [P(7101), P(7102)])).rows as J[];
    expect(rows).toEqual([{ name: P(7102), fresh: true }]);
  });

  it("권한: 새 함수 2개는 service_role만, 저장 확인은 아무도 직접 못 부름, 새 표 2개는 누구도 직접 못 읽음, 잘못된 이름은 표에 못 넣음", async () => {
    const priv = async (role: string, f: string) => (await one(`select has_function_privilege('${role}', 'public.${f}', 'execute') x`)).x;
    for (const f of ["publish_hub_image_cleanup_used_today()", "publish_hub_image_cleanup_totals(integer)", "publish_hub_image_still_unused(text[])"]) {
      expect(await priv("service_role", f), f).toBe(true);
      expect(await priv("anon", f), f).toBe(false);
      expect(await priv("authenticated", f), f).toBe(false);
    }
    for (const r of ["service_role", "anon", "authenticated"]) expect(await priv(r, "publish_hub_new_image_missing(jsonb)"), r).toBe(false);
    for (const t of ["publish_hub_image_deleting", "publish_hub_image_cleanup_quota"]) {
      for (const r of ["anon", "authenticated", "service_role"] as const) {
        const res = await run(db, r, ADMIN, `select * from public.${t}`);
        expect(res.ok, `${r} ${t}`).toBe(false);
        expect(res.code, `${r} ${t}`).toBe("42501");
      }
    }
    const bad = await run(db, null, null, "insert into public.publish_hub_image_deleting (name) values ('library/a.jpg')");
    expect(bad.ok).toBe(false);
  });
});

describe("하루 몫 원자적 예약(R2, Codex-test 검수 재현)", () => {
  const Q = (n: number) => `hub/${(0xa0000 + n).toString(16).padStart(32, "0")}.jpg`;
  const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => Q(from + i));
  const reserved = async (dayOffset = 0) =>
    Number(
      (await one("select coalesce((select reserved from public.publish_hub_image_cleanup_quota where day = (now() at time zone 'UTC')::date + $1::int), -1) r", [dayOffset])).r,
    );
  const marked = async (paths: string[]) => Number((await one("select count(*)::int n from public.publish_hub_image_deleting where name = any ($1::text[])", [paths])).n);
  beforeAll(async () => {
    await exec(db, "delete from public.publish_hub_image_cleanup_quota");
  });

  it("오늘 450 예약 상태에서 두 실행이 각각 100개를 다시 확인하면 앞 실행 50개, 뒤 실행 0개, 합 500", async () => {
    await exec(db, "insert into public.publish_hub_image_cleanup_quota (day, reserved) values ((now() at time zone 'UTC')::date, 450)");
    expect(await svc("publish_hub_image_cleanup_used_today", [])).toBe(450);
    const runA = range(1, 100);
    const runB = range(1001, 100);
    const a = (await svc("publish_hub_image_still_unused", [runA])) as string[];
    const b = (await svc("publish_hub_image_still_unused", [runB])) as string[];
    expect(a).toEqual([...runA].sort().slice(0, 50));
    expect(b).toEqual([]);
    expect(await reserved()).toBe(500);
    expect(await svc("publish_hub_image_cleanup_used_today", [])).toBe(500);
    expect(await marked(runA)).toBe(50);
    expect(await marked(runB)).toBe(0);
  });

  it("지우기가 실패해도 예약은 남고, 같은 경로로 다시 시도해도 0개(상한 유지), 표시가 남아 재사용 거절 유지", async () => {
    const runA = range(1, 50);
    await putObj(runA[0]!, 10);
    expect(await svc("publish_hub_image_still_unused", [runA])).toEqual([]);
    expect(await reserved()).toBe(500);
    expect(await saveItem([{ path: runA[0] }])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("상한을 넘는 예약은 표 제약이 거절, 어제 몫은 오늘에 안 섞이고 8일 지난 몫 행은 지움", async () => {
    const over = await run(db, null, null, "update public.publish_hub_image_cleanup_quota set reserved = 501 where day = (now() at time zone 'UTC')::date");
    expect(over.ok).toBe(false);
    await exec(db, "delete from public.publish_hub_image_cleanup_quota");
    await exec(
      db,
      "insert into public.publish_hub_image_cleanup_quota (day, reserved) values ((now() at time zone 'UTC')::date - 1, 500), ((now() at time zone 'UTC')::date - 8, 500)",
    );
    expect(await svc("publish_hub_image_cleanup_used_today", [])).toBe(0);
    const got = (await svc("publish_hub_image_still_unused", [range(2001, 3)])) as string[];
    expect(got).toHaveLength(3);
    expect(await reserved()).toBe(3);
    expect(await reserved(-1)).toBe(500);
    expect(await reserved(-8)).toBe(-1);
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
union all select 'tpriv', c.relname || ':' || r.rolname, has_table_privilege(r.oid, c.oid, 'SELECT')::text from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join pg_roles r where n.nspname = 'public' and c.relkind = 'r' and r.rolname in ('anon', 'authenticated', 'service_role')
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

describe("안전장치 migration 멈춤 조건과 운영 준비물 왕복", () => {
  it("APPLY 가운데는 migration 바이트 그대로, CR 0", () => {
    const apply = ops("APPLY.sql");
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    expect(apply.slice(apply.indexOf("begin;\n") + 7, apply.lastIndexOf("commit;\n"))).toBe(mig);
    for (const f of ["APPLY.sql", "PRECHECK.sql", "ROLLBACK.sql", "README.md"]) expect(ops(f).includes("\r"), f).toBe(false);
  });

  it("PRECHECK before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, new_objects: 0 });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, new_objects: 4, client_exec: 0 });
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

  it("정리 함수 본문이 예상과 다르면 APPLY 멈춤·아무것도 안 바뀜, CRLF 본문은 같은 지문으로 통과", async () => {
    const d = await dbUpTo(false);
    await d.exec(`create or replace function public.publish_hub_image_still_unused(p_paths text[]) returns text[] language sql security definer set search_path = '' as $$ select p_paths $$;`);
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("예상과 다릅니다");
    expect(await snap(d)).toBe(s0);
    await d.close();
    // CRLF 판: 사진 정리 migration을 CRLF로 넣은 DB
    const c = await emptyDb();
    await c.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
    for (const f of migrationFiles()) {
      const name = basename(f);
      if (name >= MIG_NAME) continue;
      const sql = readFileSync(f, "utf8");
      await c.exec(name === BASE_MIG ? sql.replace(/\n/g, "\r\n") : sql);
    }
    expect(await pre(c)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(c, ops("APPLY.sql"))).toBeNull();
    expect((await pre(c)).applied_ok).toBe(true);
    await c.close();
  });

  it("사진 정리가 없으면 멈춤", async () => {
    const d = await emptyDb();
    await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
    for (const f of migrationFiles()) if (basename(f) < BASE_MIG) await d.exec(readFileSync(f, "utf8"));
    expect(await fails(d, ops("APPLY.sql"))).toContain("먼저 적용");
    await d.close();
  });
});
