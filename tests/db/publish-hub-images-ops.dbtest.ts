/**
 * 발행 허브 사진 보관함 운영 준비물(supabase/operations/publish-hub-images) 왕복.
 * 시험용 DB에는 storage가 없어, 운영 표와 같은 칸만 가진 작은 대역(storage.buckets·storage.objects)을 만든다.
 * 실제 Supabase storage의 트리거·정책 동작은 이 시험이 증명하지 않는다(SQL 문법·멈춤 조건·결과 값만).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyDb } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "publish-hub-images", n), "utf8");
type Db = Awaited<ReturnType<typeof emptyDb>>;
let db: Db;

const STANDIN = `
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, metadata jsonb);
`;
const last = async (sql: string) => {
  const r = (await db.exec(sql)) as { rows: Record<string, unknown>[] }[];
  return r[r.length - 1]!.rows[0]!;
};
const pre = () => last(ops("PRECHECK.sql"));

beforeEach(async () => {
  db = await emptyDb();
  await db.exec(STANDIN);
}, 60_000);
afterEach(async () => {
  await db?.close();
});

describe("사진 보관함 준비물", () => {
  it("storage_delete_guards는 직접 삭제 막기 트리거만 센다(이름 길이 같은 기본 트리거는 0)", async () => {
    await db.exec(`
      create function storage.enforce_bucket_name_length() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger enforce_bucket_name_length_trigger before insert or update on storage.buckets for each row execute function storage.enforce_bucket_name_length();`);
    expect((await pre()).storage_delete_guards).toBe(0);
    await db.exec(`
      create function storage.protect_delete() returns trigger language plpgsql as $$ begin raise exception 'direct delete'; end $$;
      create trigger protect_buckets_delete before delete on storage.buckets for each statement execute function storage.protect_delete();`);
    expect((await pre()).storage_delete_guards).toBe(1);
  });
  it("PRECHECK before → APPLY(확인 줄) → PRECHECK after → 다시 APPLY 그대로 → ROLLBACK → before", async () => {
    expect(await pre()).toMatchObject({ storage_buckets: true, existing_bucket: 0, bucket_ok: false, existing_policies: 0, hub_objects: 0 });
    expect(await last(ops("APPLY.sql"))).toEqual({ bucket_private: true, bucket_ok: true, policies: 0 });
    expect(await pre()).toMatchObject({ existing_bucket: 1, bucket_ok: true, existing_policies: 0 });
    expect(await last(ops("APPLY.sql"))).toEqual({ bucket_private: true, bucket_ok: true, policies: 0 });
    await db.exec(ops("ROLLBACK.sql"));
    expect(await pre()).toMatchObject({ existing_bucket: 0, bucket_ok: false });
  });

  it("같은 이름이 공개·다른 크기·다른 형식으로 있으면 APPLY 멈춤(바꾸지 않음)", async () => {
    for (const bad of [
      "('publish-hub', 'publish-hub', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])",
      "('publish-hub', 'publish-hub', false, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])",
      "('publish-hub', 'publish-hub', false, 10485760, array['image/jpeg'])",
    ]) {
      await db.exec(`delete from storage.buckets; insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ${bad}`);
      await expect(db.exec(ops("APPLY.sql"))).rejects.toThrow(/다른 설정으로 이미 있습니다/);
      await db.exec("rollback");
      expect((await pre()).bucket_ok).toBe(false);
    }
  });

  it("사진이 하나라도 있으면 ROLLBACK 멈춤", async () => {
    await last(ops("APPLY.sql"));
    await db.exec("insert into storage.objects (bucket_id, name, metadata) values ('publish-hub', 'hub/0123456789abcdef0123456789abcdef.jpg', '{\"size\": 2048}')");
    expect(await pre()).toMatchObject({ hub_objects: 1 });
    await expect(db.exec(ops("ROLLBACK.sql"))).rejects.toThrow(/사진이 있습니다/);
    await db.exec("rollback");
    expect(await pre()).toMatchObject({ existing_bucket: 1 });
  });
});
