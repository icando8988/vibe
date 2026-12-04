/**
 * 인스타 키트 운영 SQL(supabase/operations/insta-v111)을 PGlite에서 실제로 돌린다.
 * PRECHECK 한 줄 결과 → APPLY(한 트랜잭션) → 다시 돌리면 시작 검사에서 멈춤 → 중간 실패 시 전부 되돌아감 → ROLLBACK → 재적용.
 * 시험 DB에는 storage 스키마가 없어 버킷·objects·foldername만 최소로 흉내 낸다(실제 Supabase 재검증은 운영 적용 때).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "insta-v111", n), "utf8");
const A = "00000000-0000-4000-8000-0000000000e1"; // 승인 관리자
const M = "00000000-0000-4000-8000-0000000000e2"; // 일반 회원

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

/** 스크립트 전체를 소유자로 돌린다. 실패하면 열린 트랜잭션을 닫고 오류 문구를 돌려준다. */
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
  const r = await script(ops("PRECHECK.sql"));
  if (!r.ok) throw new Error(r.message);
  expect(r.last).toHaveLength(1);
  const row = r.last[0]!;
  return {
    guards: [row.admin_guard, row.updated_at_trigger, row.storage_buckets],
    existing: [Number(row.existing_tables), Number(row.existing_buckets), Number(row.existing_policies)],
    bucketTriggers: Number(row.storage_bucket_triggers),
  };
}

beforeAll(async () => {
  db = await freshDb();
  await exec(db, STORAGE_STUB);
  await exec(
    db,
    `insert into auth.users (id) values ('${A}'), ('${M}');
     insert into public.profiles (id, display_name, approval_status) values ('${A}', 'a', 'approved'), ('${M}', 'm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${A}', 'admin', '${A}');`,
  );
  // 시험 DB는 migration이 이미 들어가 있으므로 ROLLBACK으로 적용 전 상태를 만든다(ROLLBACK 자체도 여기서 한 번 확인됨).
  const rb = await script(ops("ROLLBACK.sql"));
  if (!rb.ok) throw new Error(rb.message);
});
afterAll(async () => {
  await db?.close();
});

describe("인스타 운영 SQL(PRECHECK·APPLY·ROLLBACK)", () => {
  it("PRECHECK는 한 줄: 선행 조건 셋 true, 기존 표·버킷·정책 0, 버킷 트리거 수(시험 DB는 0)", async () => {
    expect(await precheck()).toEqual({ guards: [true, true, true], existing: [0, 0, 0], bucketTriggers: 0 });
  });

  it("APPLY 중간에 실패하면 표·버킷·정책이 하나도 남지 않는다", async () => {
    const broken = ops("APPLY.sql").replace(/^commit;$/m, "select 1 / 0;\ncommit;");
    expect(broken).not.toBe(ops("APPLY.sql"));
    const r = await script(broken);
    expect(r.ok).toBe(false);
    expect((await precheck()).existing).toEqual([0, 0, 0]);
  });

  it("APPLY는 한 번에 적용되고 마지막에 kit_instagram_applied를 돌려준다", async () => {
    const r = await script(ops("APPLY.sql"));
    expect(r.ok ? r.last : r.message).toEqual([{ result: "kit_instagram_applied" }]);
    expect((await precheck()).existing).toEqual([14, 2, 4]);
  });

  it("insta-post-images: 승인 관리자는 본인 폴더에만 올리고, 일반 회원은 못 올린다", async () => {
    const put = (sub: string, name: string) =>
      run(db, "authenticated", sub, "insert into storage.objects (bucket_id, name) values ('insta-post-images', $1)", [name]);
    expect((await put(A, `${A}/a.png`)).ok).toBe(true);
    expect((await put(A, `${M}/a.png`)).code).toBe("42501");
    expect((await put(M, `${M}/a.png`)).code).toBe("42501");
  });

  it("다시 돌리면 시작 검사에서 멈추고 아무것도 바뀌지 않는다", async () => {
    const r = await script(ops("APPLY.sql"));
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.message).toContain("precheck: already applied");
    expect((await precheck()).existing).toEqual([14, 2, 4]);
  });

  it("ROLLBACK 뒤 PRECHECK는 처음과 같고, 다시 적용할 수 있다", async () => {
    const rb = await script(ops("ROLLBACK.sql"));
    expect(rb.ok).toBe(true);
    expect((await precheck()).existing).toEqual([0, 0, 0]);
    const again = await script(ops("APPLY.sql"));
    expect(again.ok ? again.last : again.message).toEqual([{ result: "kit_instagram_applied" }]);
    expect((await precheck()).existing).toEqual([14, 2, 4]);
  });
});
