/**
 * 자료실 계정 나누기 운영 파일(operations/library-owner)을 PGlite에서 실제로 돌린다.
 * 시험 DB에는 migration이 모두 들어가 있으므로: PRECHECK(적용 뒤 값) → ROLLBACK(옛 공용으로) → PRECHECK → migration 다시 → PRECHECK.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "library-owner", n), "utf8");
const MIG = readFileSync(join(ROOT, "supabase", "migrations", "20261207140000_library_owner_scope.sql"), "utf8");
const A = "00000000-0000-4000-8000-0000000000c1";
const B = "00000000-0000-4000-8000-0000000000c2";
const RA = "10000000-0000-4000-8000-0000000000c1";

let db: Db;
const pre = async () => {
  const r = (await db.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  const row = r[r.length - 1]!.rows[0]!;
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]));
};
const seenByB = async () => (await run(db, "authenticated", B, `select count(*)::int as n from public.library_items`)).rows[0];

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${A}'), ('${B}');
     insert into public.profiles (id, display_name, approval_status) values ('${A}', 'a', 'approved'), ('${B}', 'b', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${A}', 'admin', '${A}'), ('${B}', 'admin', '${A}');
     insert into public.library_items (id, section, title, original_name, ext, kind, mime_type, byte_size, storage_path, uploaded_by)
       values ('${RA}', 'general', '사진', '사진.jpg', 'jpg', 'image', 'image/jpeg', 1000, '${RA}.jpg', '${A}');`,
  );
});
afterAll(async () => {
  await db?.close();
});

describe("자료실 계정 나누기 운영 파일", () => {
  it("적용된 상태: 새 정책 1·옛 정책 0, 주인 1명, 승인 관리자 2명, B는 A 자료를 못 봄", async () => {
    expect(await pre()).toEqual({ v2_applied: 1, old_policy: 0, new_policy: 1, rows_total: 1, rows_no_owner: 0, owners: 1, approved_admins: 2 });
    expect(await seenByB()).toEqual({ n: 0 });
  });
  it("ROLLBACK: 옛 공용으로(B도 보임), 통계는 호출자 권한으로 돌아감", async () => {
    const r = (await db.exec(ops("ROLLBACK.sql"))) as { rows: Record<string, unknown>[] }[];
    expect(r[r.length - 1]!.rows).toEqual([{ result: "library_owner_scope_rolled_back" }]);
    expect(await pre()).toMatchObject({ old_policy: 1, new_policy: 0 });
    expect(await seenByB()).toEqual({ n: 1 });
    const f = await run(db, null, null, `select prosecdef from pg_proc where proname = 'library_stats'`);
    expect(f.rows[0]).toEqual({ prosecdef: false });
  });
  it("migration을 다시 적용하면 다시 계정별(되돌리기 뒤 재적용 가능)", async () => {
    await db.exec(MIG);
    expect(await pre()).toMatchObject({ old_policy: 0, new_policy: 1 });
    expect(await seenByB()).toEqual({ n: 0 });
  });
  it("PRECHECK는 읽기만", () => {
    expect(ops("PRECHECK.sql")).not.toMatch(/\b(insert|update|delete|create|alter|drop|grant|revoke)\b/i);
  });
});
