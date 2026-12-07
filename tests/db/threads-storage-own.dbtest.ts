/**
 * 쓰레드 그림 보관함(post-images) 쓰기 정책 본인 폴더 제한(operations/threads-kit/*_STORAGE_OWN.sql)을 PGlite에서 실제로 돌린다.
 * 옛 APPLY_STORAGE.sql(지금 운영 상태) → PRECHECK → APPLY → 권한 확인 → 다시 APPLY → ROLLBACK → 다시 APPLY.
 * 시험 DB에는 storage 스키마가 없어 버킷·objects·foldername만 최소로 흉내 낸다(kit-instagram-ops.dbtest와 같은 흉내).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ops = (n: string) => readFileSync(join(ROOT, "operations", "threads-kit", n), "utf8");
const A = "00000000-0000-4000-8000-0000000000f1"; // 승인 관리자
const B = "00000000-0000-4000-8000-0000000000f2"; // 다른 승인 관리자
const P = "00000000-0000-4000-8000-0000000000f3"; // 승인 전 관리자
const M = "00000000-0000-4000-8000-0000000000f4"; // 일반 회원

const STORAGE_STUB = `
create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable
  as $f$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
grant usage on schema storage to anon, authenticated;
grant select on storage.objects to anon;
grant select, insert, update, delete on storage.objects to authenticated;
`;

let db: Db;

async function script(sql: string): Promise<{ ok: true; last: Record<string, unknown>[] } | { ok: false; message: string }> {
  try {
    const res = (await db.exec(sql)) as { rows: Record<string, unknown>[] }[];
    return { ok: true, last: res[res.length - 1]?.rows ?? [] };
  } catch (e) {
    await db.exec("rollback");
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

async function precheck() {
  const r = await script(ops("PRECHECK_STORAGE_OWN.sql"));
  if (!r.ok) throw new Error(r.message);
  expect(r.last).toHaveLength(1);
  const row = r.last[0]!;
  return {
    pub: row.bucket_public,
    count: Number(row.policy_count),
    own: Number(row.own_folder_policies),
    names: (row.policies as { name: string }[]).map((p) => p.name),
    total: Number(row.objects_total),
    outside: Number(row.objects_outside_own_folder),
  };
}

const put = (sub: string, name: string) =>
  run(db, "authenticated", sub, "insert into storage.objects (bucket_id, name) values ('post-images', $1)", [name]);
const del = (sub: string, name: string) =>
  run(db, "authenticated", sub, "delete from storage.objects where bucket_id = 'post-images' and name = $1 returning id", [name]);
const ren = (sub: string, from: string, to: string) =>
  run(db, "authenticated", sub, "update storage.objects set name = $2 where bucket_id = 'post-images' and name = $1 returning id", [from, to]);

beforeAll(async () => {
  db = await freshDb();
  await exec(db, STORAGE_STUB);
  await exec(
    db,
    `insert into auth.users (id) values ('${A}'), ('${B}'), ('${P}'), ('${M}');
     insert into public.profiles (id, display_name, approval_status) values ('${A}', 'a', 'approved'), ('${B}', 'b', 'approved'), ('${P}', 'p', 'pending'), ('${M}', 'm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${A}', 'admin', '${A}'), ('${B}', 'admin', '${A}'), ('${P}', 'admin', '${A}');`,
  );
  // 지금 운영 상태 = 옛 APPLY_STORAGE.sql
  const old = await script(ops("APPLY_STORAGE.sql"));
  if (!old.ok) throw new Error(old.message);
  await exec(db, `insert into storage.objects (bucket_id, name) values ('post-images', '${B}/b.png'), ('post-images', 'loose.png')`);
});
afterAll(async () => {
  await db?.close();
});

describe("쓰레드 보관함 본인 폴더 제한(*_STORAGE_OWN.sql)", () => {
  it("적용 전: 구멍 확인 — 관리자 A가 B 폴더에 올리고 B 파일을 지울 수 있음", async () => {
    expect(await precheck()).toMatchObject({ pub: true, count: 4, own: 0, total: 2, outside: 1 });
    expect((await precheck()).names).toEqual([
      "threads_kit_images_delete_admin", "threads_kit_images_insert_admin", "threads_kit_images_select_public", "threads_kit_images_update_admin",
    ]);
    expect((await put(A, `${B}/x.png`)).ok).toBe(true); // run은 롤백되므로 남지 않음
    expect((await del(A, `${B}/b.png`)).rows).toHaveLength(1);
  });

  it("APPLY: 한 번에 적용, 결과 줄, 정책 4개 중 쓰기 3개가 본인 폴더 조건", async () => {
    const r = await script(ops("APPLY_STORAGE_OWN.sql"));
    expect(r.ok ? r.last : r.message).toEqual([{ result: "threads_storage_own_folder_applied" }]);
    expect(await precheck()).toMatchObject({ pub: true, count: 4, own: 3, total: 2 });
  });

  it("적용 뒤: 승인 관리자는 본인 폴더만 올리기·이름 바꾸기·지우기, 남의 폴더·폴더 밖은 거절", async () => {
    expect((await put(A, `${A}/a.png`)).ok).toBe(true);
    expect((await put(A, `${B}/a.png`)).code).toBe("42501");
    expect((await put(A, "loose2.png")).code).toBe("42501");
    expect((await del(A, `${B}/b.png`)).rows ?? []).toHaveLength(0); // 보이지 않는 행은 지워지지 않음
    expect((await ren(A, `${B}/b.png`, `${A}/b.png`)).rows ?? []).toHaveLength(0);
    expect((await del(B, `${B}/b.png`)).rows).toHaveLength(1);
    expect((await ren(B, `${B}/b.png`, `${A}/b.png`)).code).toBe("42501"); // 남의 폴더로 옮기기 거절
  });

  it("적용 뒤: 승인 전 관리자·일반 회원은 본인 폴더라도 못 올림, 누구나 읽기는 그대로", async () => {
    expect((await put(P, `${P}/a.png`)).code).toBe("42501");
    expect((await put(M, `${M}/a.png`)).code).toBe("42501");
    const r = await run(db, "anon", null, "select count(*)::int as n from storage.objects where bucket_id = 'post-images'");
    expect(r.rows[0]).toEqual({ n: 2 });
  });

  it("다시 APPLY해도 같은 결과(두 번 적용 안전)", async () => {
    const r = await script(ops("APPLY_STORAGE_OWN.sql"));
    expect(r.ok).toBe(true);
    expect(await precheck()).toMatchObject({ count: 4, own: 3 });
  });

  it("ROLLBACK은 옛 정책으로 돌리고(구멍 다시 열림), 다시 APPLY 가능", async () => {
    const rb = await script(ops("ROLLBACK_STORAGE_OWN.sql"));
    expect(rb.ok ? rb.last : rb.message).toEqual([{ result: "threads_storage_own_folder_rolled_back" }]);
    expect(await precheck()).toMatchObject({ count: 4, own: 0 });
    expect((await put(A, `${B}/x.png`)).ok).toBe(true);
    const again = await script(ops("APPLY_STORAGE_OWN.sql"));
    expect(again.ok).toBe(true);
    expect((await put(A, `${B}/x.png`)).code).toBe("42501");
  });

  it("버킷·읽기 정책이 없으면 APPLY는 시작 검사에서 멈추고 아무것도 바꾸지 않음", async () => {
    await exec(db, "drop policy threads_kit_images_select_public on storage.objects");
    const r = await script(ops("APPLY_STORAGE_OWN.sql"));
    expect(r.ok ? "" : r.message).toContain("precheck: Threads storage policies are not the expected four");
    await exec(db, "create policy threads_kit_images_select_public on storage.objects for select to public using(bucket_id='post-images')");
  });
});

describe("쓰레드 보관함 SQL 글자 확인", () => {
  it("옛 APPLY_STORAGE.sql은 고치지 않음, ROLLBACK 정책 본문은 옛 파일과 같음", () => {
    const old = ops("APPLY_STORAGE.sql");
    const rb = ops("ROLLBACK_STORAGE_OWN.sql");
    for (const n of ["insert", "update", "delete"]) {
      const pick = (s: string) => s.slice(s.indexOf(`create policy threads_kit_images_${n}_admin`), s.indexOf(";", s.indexOf(`create policy threads_kit_images_${n}_admin`)));
      expect(pick(rb)).toBe(pick(old));
    }
  });
  it("PRECHECK은 읽기만", () => {
    expect(ops("PRECHECK_STORAGE_OWN.sql")).not.toMatch(/\b(insert|update|delete|create|alter|drop|grant|revoke)\b/i);
  });
});
