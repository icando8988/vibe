import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, run, type Db } from "./harness.mjs";

const sql = (name: string) => readFileSync(`supabase/operations/kit-wordpress/${name}.sql`, "utf8");
const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
let db: Db;

beforeAll(async () => {
  db = await emptyDb();
  await db.exec(readFileSync("tests/db/supabase-stub.sql", "utf8"));
  // 운영 main 상태(이번 후보의 허브 DB 네 묶음 전)에서 시험한다. 공통 원문이 있으면 ROLLBACK은 순서 검사로 멈춘다(publish-hub-ops-chain.dbtest.ts).
  const later = ["20261210140000_kit_wordpress.sql", "20261210150000_publish_hub_image_cleanup_guards.sql", "20261210160000_publish_hub_common_source.sql", "20261210170000_publish_hub_blog_images_handoff.sql", "20261211170000_tistory_extension.sql", "20261212130100_kit_blogger.sql"];
  for (const file of migrationFiles()) {
    if (!later.some((name) => file.endsWith(name))) await db.exec(readFileSync(file, "utf8"));
  }
  await db.exec(`
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text references storage.buckets, name text);
  `);
});

afterAll(async () => { await db?.close(); });

async function rejectsAndResets(statement: string, message: RegExp) {
  await expect(db.exec(statement)).rejects.toThrow(message);
  await db.exec("rollback");
}

describe("워드프레스 운영 SQL", () => {
  it("기존 계정 설정과 스위치를 보존하고, 데이터가 없는 경우에만 되돌린다", async () => {
    const sharedSettings = async () => ({
      keyRule: (await db.query("select pg_get_constraintdef(oid) as definition from pg_constraint where conname = 'distribution_operator_api_keys_provider_check'")).rows,
      hub: (await db.query("select * from public.publish_hub_settings")).rows,
      switches: (await db.query("select * from public.distribution_runtime_controls order by scope")).rows,
    });
    const before = await sharedSettings();
    await db.exec(sql("PRECHECK"));
    await db.exec(sql("APPLY"));
    await db.exec(sql("POSTCHECK"));
    expect(await sharedSettings()).toEqual(before);
    await rejectsAndResets(sql("APPLY"), /이미 있습니다/);

    await db.query("insert into auth.users (id) values ($1), ($2)", [owner, other]);
    await db.query("insert into public.wba_posts (user_id, platform, title) values ($1,'wordpress','내 원고'), ($2,'wordpress','다른 원고')", [owner, other]);
    const read = await run(db, "authenticated", owner, "select title from public.wba_posts");
    expect(read.rows).toEqual([{ title: "내 원고" }]);
    expect(await run(db, "authenticated", owner, "insert into public.wba_posts(user_id, platform) values ($1,'wordpress')", [owner])).toMatchObject({ ok: false, code: "42501" });
    expect(await run(db, null, null, "insert into public.wba_posts(user_id, platform) values ($1,'blogger')", [owner])).toMatchObject({ ok: false, code: "23514" });
    await rejectsAndResets(sql("ROLLBACK"), /남아 있습니다/);
    expect((await db.query("select title from public.wba_posts")).rows).toHaveLength(2);

    await db.exec("delete from public.wba_posts; insert into storage.objects (bucket_id, name) values ('wba-images','test.jpg');");
    await rejectsAndResets(sql("ROLLBACK"), /남아 있습니다/);
    await db.exec("delete from storage.objects;");
    await db.exec(sql("ROLLBACK"));
    expect(await sharedSettings()).toEqual(before);
    await db.exec(sql("PRECHECK"));
  });
});
