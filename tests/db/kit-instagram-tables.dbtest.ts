/**
 * 인스타 키트 v1.11 표(20261204150000). migration이 실제로 적용되고, 관리자 본인 행만·토큰 열 0·예약 토큰 해시 비공개를 지킨다.
 * run()은 매번 롤백하므로 시험용 행은 beforeAll의 exec(소유자, 커밋)로 넣는다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const A = "00000000-0000-4000-8000-0000000000d1"; // 승인 관리자
const B = "00000000-0000-4000-8000-0000000000d2"; // 다른 승인 관리자
const P = "00000000-0000-4000-8000-0000000000d3"; // 승인 전 관리자
const M = "00000000-0000-4000-8000-0000000000d4"; // 일반 회원
const TABLES = [
  "insta_accounts", "insta_posts", "insta_post_slides", "insta_candidates", "insta_member_scheduler", "cns_member_scheduler",
  "insta_newsblur_accounts", "insta_member_platform_accounts", "insta_integration_catalog", "insta_work_inbox",
  "insta_member_watch_accounts", "cns_projects", "cns_templates", "cns_insta_posts",
];

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${A}'), ('${B}'), ('${P}'), ('${M}');
     insert into public.profiles (id, display_name, approval_status) values
       ('${A}', 'a', 'approved'), ('${B}', 'b', 'approved'), ('${P}', 'p', 'pending'), ('${M}', 'm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${A}', 'admin', '${A}'), ('${B}', 'admin', '${A}'), ('${P}', 'admin', '${A}');
     insert into public.insta_posts (user_id, caption) values ('${A}', 'A 글'), ('${B}', 'B 글');
     insert into public.insta_member_scheduler (user_id, mode, token_hash) values ('${A}', 'cronjob', 'hash-a');
     insert into public.insta_accounts (user_id, ig_user_id, access_token) values ('${A}', '1784', 'enc:v1:sealed');`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

describe("인스타 키트 표", () => {
  it("14개 표가 모두 있고 RLS가 켜져 있다", async () => {
    const r = await run(db, null, null, `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = any($1)`, [TABLES]);
    expect(r.rows).toHaveLength(14);
    for (const row of r.rows) expect(row.relrowsecurity, String(row.relname)).toBe(true);
  });

  it("토큰·비밀번호 표 세 개는 로그인 회원(관리자 포함)·비로그인 모두 읽고 쓸 수 없다", async () => {
    for (const t of ["insta_accounts", "insta_newsblur_accounts", "insta_member_platform_accounts"]) {
      for (const [role, sub] of [["authenticated", A], ["anon", null]] as const) {
        const sel = await run(db, role, sub, `select * from public.${t}`);
        expect(sel.ok, `${role} ${t}`).toBe(false);
        expect(sel.code).toBe("42501");
      }
      expect((await run(db, "authenticated", A, `select user_id from public.${t}`)).ok).toBe(false);
    }
    expect((await run(db, "authenticated", A, `insert into public.insta_accounts (user_id, ig_user_id, access_token) values ('${A}', '9', 'plain')`)).ok).toBe(false);
  });

  it("서버(service_role)는 토큰 표를 다룬다", async () => {
    const r = await run(db, "service_role", null, `select access_token from public.insta_accounts where user_id = '${A}'`);
    expect(r.ok).toBe(true);
    expect(r.rows[0]?.access_token).toBe("enc:v1:sealed");
  });

  it("게시글: 관리자는 본인 행만 보고 쓰며, 승인 전 관리자·일반 회원·비로그인은 0행 또는 거절", async () => {
    const a = await run(db, "authenticated", A, `select caption from public.insta_posts`);
    expect(a.rows.map((r) => r.caption)).toEqual(["A 글"]);
    expect((await run(db, "authenticated", A, `insert into public.insta_posts (user_id, caption) values ('${A}', '새 글')`)).ok).toBe(true);
    expect((await run(db, "authenticated", A, `insert into public.insta_posts (user_id, caption) values ('${B}', '남의 글')`)).ok).toBe(false);
    const upd = await run(db, "authenticated", A, `update public.insta_posts set caption = 'x' where user_id = '${B}'`);
    expect(upd.rowCount).toBe(0);
    for (const sub of [P, M]) {
      expect((await run(db, "authenticated", sub, `select caption from public.insta_posts`)).rows).toHaveLength(0);
      expect((await run(db, "authenticated", sub, `insert into public.insta_posts (user_id, caption) values ('${sub}', 'x')`)).ok).toBe(false);
    }
    expect((await run(db, "anon", null, `select caption from public.insta_posts`)).ok).toBe(false);
  });

  it("예약 실행 표: 관리자 본인 행은 읽되 token_hash 열은 못 읽고, 쓰기는 못 한다", async () => {
    const ok = await run(db, "authenticated", A, `select mode, active, paused from public.insta_member_scheduler`);
    expect(ok.ok).toBe(true);
    expect(ok.rows).toHaveLength(1);
    const hash = await run(db, "authenticated", A, `select token_hash from public.insta_member_scheduler`);
    expect(hash.ok).toBe(false);
    expect(hash.code).toBe("42501");
    expect((await run(db, "authenticated", A, `update public.insta_member_scheduler set paused = true`)).ok).toBe(false);
    expect((await run(db, "authenticated", B, `select mode from public.insta_member_scheduler`)).rows).toHaveLength(0);
    expect((await run(db, "authenticated", A, `select token_hash from public.cns_member_scheduler`)).ok).toBe(false);
  });
});
