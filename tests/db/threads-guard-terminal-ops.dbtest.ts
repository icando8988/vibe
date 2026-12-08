/**
 * 쓰레드 지킴 트리거: 끝 상태(failed·publish_unknown)는 관리자 확인 건너뜀(BE-INSTA-PUBLISH-SAFETY R2 3-2) — migration·운영 파일을 PGlite에서 실제로.
 * 1. 관리자 자격을 잃은 주인의 예약 글이 있어도 claim이 막히지 않고(그 글은 failed), 다른 관리자 글은 정상으로 잡힌다.
 * 2. 멈춘 「게시 중」 정리(publish_unknown)도 그 주인 글에 된다.
 * 3. 그 밖은 예전처럼 막힘: 예약·게시 중으로 바꾸기, 주인·연결 바꾸기, 새로 넣기, 연결 없는 예약.
 * 4. ROLLBACK은 옛 본문으로(claim이 다시 막힘), 다시 적용 가능, 모르는 본문이면 적용·되돌리기 모두 멈춤.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "threads-guard-terminal", n), "utf8");
const MIG = readFileSync(join(ROOT, "supabase", "migrations", "20261209120100_kit_threads_guard_terminal_status.sql"), "utf8");
const OLD_MD5 = "33274fb6407a03dbe237afa82d991026";
const NEW_MD5 = "7ed25c358f68e6b04de3eff045c2c11a";
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const EX = "00000000-0000-4000-8000-0000000000a2";
const C_ADMIN = "00000000-0000-4000-8000-0000000000b2";
const C_EX = "00000000-0000-4000-8000-0000000000b1";
const P_EX = "00000000-0000-4000-8000-0000000000c1";
const P_ADMIN = "00000000-0000-4000-8000-0000000000c2";
const P_EX_STUCK = "00000000-0000-4000-8000-0000000000c3";

let db: Db;
const pre = async () => {
  const r = (await db.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  const row = r[r.length - 1]!.rows[0]!;
  return { fn_md5: String(row.fn_md5), trigger_on: Number(row.trigger_on), blocked_due: Number(row.blocked_due), stuck_non_admin: Number(row.stuck_non_admin) };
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
const claim = () => run(db, "service_role", null, `select post_id from public.kit_threads_claim_due_posts('w-claim',null,10)`);

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id) values ('${ADMIN}'),('${EX}');
    insert into public.profiles (id,display_name,approval_status) values ('${ADMIN}','a','approved'),('${EX}','b','approved') on conflict (id) do update set approval_status='approved';
    insert into public.role_assignments (user_id,role,granted_by) values ('${ADMIN}','admin','${ADMIN}'),('${EX}','admin','${ADMIN}');
    insert into public.distribution_channel_connections (id,owner_id,channel,provider_account_id,scopes,status,expires_at,key_version)
      values ('${C_EX}','${EX}','threads','x',array['threads_basic','threads_content_publish'],'connected',now()+interval '30 days',1),
             ('${C_ADMIN}','${ADMIN}','threads','y',array['threads_basic','threads_content_publish'],'connected',now()+interval '30 days',1);
    insert into public.threads_posts (id,user_id,content,status,connection_id,scheduled_at) values
      ('${P_EX}','${EX}','ex post','scheduled','${C_EX}',now()-interval '2 minutes'),
      ('${P_ADMIN}','${ADMIN}','admin post','scheduled','${C_ADMIN}',now()-interval '1 minute'),
      ('${P_EX_STUCK}','${EX}','ex stuck','publishing','${C_EX}',null);
    delete from public.role_assignments where user_id='${EX}';
    alter table public.threads_posts disable trigger user;
    update public.threads_posts set updated_at = now() - interval '11 minutes' where id='${P_EX_STUCK}';
    alter table public.threads_posts enable trigger user;`);
});
afterAll(async () => {
  await db?.close();
});

describe("적용된 상태", () => {
  it("PRECHECK: 새 지문, 트리거 켜짐, 막을 수 있는 예약 글 1, 멈춘 글 1", async () => {
    expect(await pre()).toEqual({ fn_md5: NEW_MD5, trigger_on: 1, blocked_due: 1, stuck_non_admin: 1 });
  });

  it("claim이 막히지 않는다: 자격 잃은 주인 글은 failed, 관리자 글은 잡힘", async () => {
    const r = await run(db, "service_role", null, `with c as (select post_id from public.kit_threads_claim_due_posts('w1',null,10))
      select (select array_agg(post_id::text) from c) as claimed`);
    expect(r).toMatchObject({ ok: true, rows: [{ claimed: [P_ADMIN] }] });
  });

  it("자격 잃은 주인의 멈춘 「게시 중」도 publish_unknown으로 정리된다", async () => {
    const r = await run(db, "service_role", null, `update public.threads_posts set status='publish_unknown', error_message='정리', dispatch_worker_id=null
      where id='${P_EX_STUCK}' and status='publishing' and updated_at < now() - interval '10 minutes' returning status`);
    expect(r).toMatchObject({ ok: true, rows: [{ status: "publish_unknown" }] });
  });

  it.each([
    ["예약으로", `update public.threads_posts set status='scheduled' where id='${P_EX_STUCK}'`],
    ["게시 중으로", `update public.threads_posts set status='publishing' where id='${P_EX}'`],
    ["게시됨으로", `update public.threads_posts set status='published' where id='${P_EX}'`],
    ["주인을 바꾸며 failed", `update public.threads_posts set status='failed', user_id='${EX}' where id='${P_ADMIN}'`],
    ["연결을 바꾸며 failed", `update public.threads_posts set status='failed', connection_id='${C_ADMIN}' where id='${P_EX}'`],
    ["새로 넣기(failed라도)", `insert into public.threads_posts (user_id,content,status) values ('${EX}','new','failed')`],
  ])("그 밖은 예전처럼 관리자 확인: %s → 42501", async (_n, sql) => {
    expect(await run(db, "service_role", null, sql)).toMatchObject({ ok: false, code: "42501" });
  });

  it("관리자 글도 연결 없는 예약은 예전처럼 거절", async () => {
    expect(await run(db, "service_role", null, `update public.threads_posts set status='scheduled', connection_id=null where id='${P_ADMIN}'`)).toMatchObject({ ok: false, code: "23514" });
  });

  it("다시 적용하면 그대로(멱등)", async () => {
    await db.exec(MIG);
    expect((await pre()).fn_md5).toBe(NEW_MD5);
  });
});

describe("ROLLBACK", () => {
  it("옛 본문으로 되돌리면 claim이 다시 42501로 막힌다(되돌림 효과 확인), 두 번 실행해도 건너뜀", async () => {
    const r = (await db.exec(ops("ROLLBACK.sql"))) as { rows: Record<string, unknown>[] }[];
    expect(r[r.length - 1]!.rows).toEqual([{ result: "threads_guard_terminal_rolled_back" }]);
    expect((await pre()).fn_md5).toBe(OLD_MD5);
    expect(await claim()).toMatchObject({ ok: false, code: "42501" });
    await db.exec(ops("ROLLBACK.sql"));
    expect((await pre()).fn_md5).toBe(OLD_MD5);
  });

  it("되돌린 뒤 migration을 다시 적용하면 다시 새 본문, claim도 다시 됨", async () => {
    await db.exec(MIG);
    expect((await pre()).fn_md5).toBe(NEW_MD5);
    expect(await claim()).toMatchObject({ ok: true });
  });
});

describe("모르는 본문이면 적용·되돌리기 모두 멈추고 그대로", () => {
  it("운영에서 누가 함수를 고쳐 놓았으면 덮어쓰지 않는다", async () => {
    await exec(db, `create or replace function public.kit_threads_assert_post_connection()
      returns trigger language plpgsql security definer set search_path = '' as $$ begin return new; end; $$;`);
    const unknown = (await pre()).fn_md5;
    expect([OLD_MD5, NEW_MD5]).not.toContain(unknown);
    expect(await fails(MIG)).toMatch(/함수 본문이 예상\(12-04 옛 것 또는 이 새 것\)과 다름/);
    expect((await pre()).fn_md5).toBe(unknown);
    expect(await fails(ops("ROLLBACK.sql"))).toMatch(/함수 본문이 예상과 다름/);
    expect((await pre()).fn_md5).toBe(unknown);
  });
});

describe("PRECHECK", () => {
  it("읽기만(바꾸는 문장 없음)", () => {
    expect(ops("PRECHECK.sql")).not.toMatch(/\b(insert|update|delete|alter|drop|create|truncate)\b/i);
  });
});
