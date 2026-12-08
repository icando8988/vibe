/**
 * 인스타 게시 결과 모름 상태(BE-INSTA-PUBLISH-SAFETY R2) migration·운영 파일(operations/insta-publish-unknown)을 PGlite에서 실제로 돌린다.
 * 시험 DB에는 migration이 모두 들어가 있으므로: PRECHECK(적용 뒤) → 다시 적용(건너뜀) → ROLLBACK(남은 글 있으면 멈춤 → 정리 뒤 좁힘)
 * → 다시 적용 → 목록 밖 값이 있으면 적용·되돌리기 모두 멈추고 그대로. 관리자 본인 권한으로 publish_unknown 기록·조건부 다시 잡기.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "insta-publish-unknown", n), "utf8");
const MIG = readFileSync(join(ROOT, "supabase", "migrations", "20261209120000_insta_posts_publish_unknown.sql"), "utf8");
const ADMIN = "00000000-0000-4000-8000-0000000000f1";
const POST = "10000000-0000-4000-8000-0000000000f1";
const OLD = "draft,failed,published,publishing,scheduled";
const NEW = "draft,failed,publish_unknown,published,publishing,scheduled";

let db: Db;
const pre = async () => {
  const r = (await db.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  const row = r[r.length - 1]!.rows[0]!;
  return { status_values: String(row.status_values), value_count: Number(row.value_count), unknown_rows: Number(row.unknown_rows), stuck_publishing: Number(row.stuck_publishing) };
};
const fails = async (sql: string) => {
  try {
    await db.exec(sql);
    return null;
  } catch (e) {
    await db.exec("rollback").catch(() => undefined);
    return String((e as Error).message);
  }
};
const setConstraint = (vals: string[]) =>
  exec(db, `alter table public.insta_posts drop constraint insta_posts_status_check;
    alter table public.insta_posts add constraint insta_posts_status_check check (status = any (array[${vals.map((v) => `'${v}'`).join(",")}]::text[]));`);

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id) values ('${ADMIN}');
    insert into public.profiles (id, display_name, approval_status) values ('${ADMIN}', 'insta admin', 'approved')
      on conflict (id) do update set approval_status = 'approved';
    insert into public.role_assignments (user_id, role, granted_by) values ('${ADMIN}', 'admin', '${ADMIN}');
    insert into public.insta_posts (id, user_id, caption, status) values ('${POST}', '${ADMIN}', '글', 'publishing');`);
});
afterAll(async () => {
  await db?.close();
});

describe("migration 적용 상태", () => {
  it("PRECHECK: 6값, 결과 모름 글 0", async () => {
    expect(await pre()).toMatchObject({ status_values: NEW, value_count: 6, unknown_rows: 0 });
  });

  it("관리자 본인 권한(즉시 게시 경로)으로 publishing → publish_unknown 기록 가능", async () => {
    const r = await run(db, "authenticated", ADMIN, `update public.insta_posts set status='publish_unknown', error_message='결과 모름' where id='${POST}' and user_id='${ADMIN}' returning status`);
    expect(r).toMatchObject({ ok: true, rows: [{ status: "publish_unknown" }] });
  });

  it("조건부 다시 잡기: publish_unknown일 때만 publishing으로, 두 번째는 0행", async () => {
    await exec(db, `update public.insta_posts set status='publish_unknown' where id='${POST}'`);
    const claim = `update public.insta_posts set status='publishing', error_message=null where id='${POST}' and user_id='${ADMIN}' and status in ('publish_unknown') returning id`;
    const r = await run(db, "authenticated", ADMIN, `with first as (${claim}) select (select count(*) from first)::int as n`);
    expect(r).toMatchObject({ ok: true, rows: [{ n: 1 }] });
    await exec(db, `update public.insta_posts set status='publishing' where id='${POST}'`);
    expect(await run(db, "authenticated", ADMIN, claim)).toMatchObject({ ok: true, rows: [] });
  });

  it("멈춘 게시 중 다시 잡기: 화면에서 본 updated_at 그대로일 때만(그 사이 바뀌면 0행)", async () => {
    const seen = ((await db.query(`select updated_at::text as u from public.insta_posts where id='${POST}'`)).rows[0] as { u: string }).u;
    const claim = `update public.insta_posts set status='publishing', error_message=null where id='${POST}' and user_id='${ADMIN}' and status in ('publishing') and updated_at = '${seen}'::timestamptz returning id`;
    expect(await run(db, "authenticated", ADMIN, claim)).toMatchObject({ ok: true, rows: [{ id: POST }] });
    await exec(db, `update public.insta_posts set error_message='다른 실행이 손댐' where id='${POST}'`); // 트리거가 updated_at을 바꿈
    expect(await run(db, "authenticated", ADMIN, claim)).toMatchObject({ ok: true, rows: [] });
  });

  it("다시 적용하면 건너뜀(그대로 6값)", async () => {
    await db.exec(MIG);
    expect(await pre()).toMatchObject({ status_values: NEW, value_count: 6 });
  });
});

describe("ROLLBACK", () => {
  it("publish_unknown 글이 남아 있으면 멈추고 아무것도 안 바뀜", async () => {
    await exec(db, `update public.insta_posts set status='publish_unknown' where id='${POST}'`);
    expect(await fails(ops("ROLLBACK.sql"))).toMatch(/publish_unknown 글 1건/);
    expect(await pre()).toMatchObject({ status_values: NEW, unknown_rows: 1 });
  });

  it("정리 뒤에는 옛 5값으로 좁히고, publish_unknown은 다시 거절, 두 번 실행해도 건너뜀", async () => {
    await exec(db, `update public.insta_posts set status='failed' where id='${POST}'`);
    const r = (await db.exec(ops("ROLLBACK.sql"))) as { rows: Record<string, unknown>[] }[];
    expect(r[r.length - 1]!.rows).toEqual([{ result: "insta_publish_unknown_rolled_back" }]);
    expect(await pre()).toMatchObject({ status_values: OLD, value_count: 5 });
    expect(await run(db, null, null, `update public.insta_posts set status='publish_unknown' where id='${POST}'`)).toMatchObject({ ok: false, code: "23514" });
    await db.exec(ops("ROLLBACK.sql"));
    expect(await pre()).toMatchObject({ status_values: OLD });
  });

  it("되돌린 뒤 migration을 다시 적용하면 다시 6값", async () => {
    await db.exec(MIG);
    expect(await pre()).toMatchObject({ status_values: NEW, value_count: 6 });
  });
});

describe("목록 밖 값이 있으면 적용·되돌리기 모두 멈추고 그대로", () => {
  it.each([
    ["소문자 값", "hold"],
    ["숫자 든 값", "x_key_v2"],
    ["대문자 든 값", "Extra_Key"],
  ])("%s(%s)", async (_n, extra) => {
    for (const base of [OLD.split(","), NEW.split(",")]) {
      await setConstraint([...base, extra]);
      const expected = [...base, extra].sort().join(",");
      expect(await fails(MIG)).toMatch(/예상\(5값 또는 적용 뒤 6값\)과 다름/);
      expect((await pre()).status_values).toBe(expected);
      expect(await fails(ops("ROLLBACK.sql"))).toMatch(/예상\(6값 또는 5값\)과 다름/);
      expect((await pre()).status_values).toBe(expected);
    }
    await setConstraint(NEW.split(","));
  });
});

describe("PRECHECK", () => {
  it("읽기만(바꾸는 문장 없음), 6분 넘게 멈춘 게시 중 글 수를 센다", async () => {
    expect(ops("PRECHECK.sql")).not.toMatch(/\b(insert|update|delete|alter|drop|create|truncate)\b/i);
    await exec(db, `alter table public.insta_posts disable trigger user;
      update public.insta_posts set status='publishing', updated_at = now() - interval '7 minutes' where id='${POST}';
      alter table public.insta_posts enable trigger user;`);
    expect(await pre()).toMatchObject({ stuck_publishing: 1 });
  });
});
