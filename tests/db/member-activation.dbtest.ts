/**
 * 일반 회원 자동 활성화(BE-AUTO-SIGNUP-ACTIVATION-20261202) — migration 20261204160000 실행 시험.
 * 대상: Supabase 대체 스텁 위 PostgreSQL(PGlite). GoTrue가 email_confirmed_at을 채우는 동작은 owner UPDATE로 흉내 낸다.
 * 고정 UUID는 시험용 가짜 식별자다.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const U = {
  NEW: "00000000-0000-4000-8000-0000000000e1", // 새 가입(미인증 → 인증)
  PRE: "00000000-0000-4000-8000-0000000000e2", // 가입 때 이미 인증(관리자 생성 등)
  OLD: "00000000-0000-4000-8000-0000000000e3", // 기준 시각 이전의 기존 승인 대기
  REJ: "00000000-0000-4000-8000-0000000000e4", // 인증 전에 반려된 새 가입
  ACTADM: "00000000-0000-4000-8000-0000000000e5", // 활성 회원 + admin 역할(관리자 승인 없음)
  ADM: "00000000-0000-4000-8000-0000000000e6", // 승인 관리자
} as const;

// 활성화에는 이 회원에 연결된 사용된 동의 근거가 필요하다(묶음 C R3). 활성화 대상 가입은 서버 발급 → 훅 사용 처리 → 가입 순서로 만든다.
const VERSION = "draft-20261204";

let db: Db;
const status = async (id: string) =>
  (await run(db, null, null, "select approval_status, approval_changed_by from public.profiles where id = $1", [id])).rows[0] as
    | { approval_status: string; approval_changed_by: string | null }
    | undefined;
const confirm = (id: string) => exec(db, "update auth.users set email_confirmed_at = now() where id = $1", [id]);
const asMember = (sub: string, sql: string, params: unknown[] = []) => run(db, "authenticated", sub, sql, params);
// run()은 매번 되돌리므로, 발급·훅 사용 처리처럼 남아야 하는 호출은 역할을 바꿔 실행하고 저장한다.
const runCommit = async (role: string, sql: string, params: unknown[]) => {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    const res = await db.query(sql, params);
    await db.exec("commit");
    return res.rows;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
};
const consentSignup = async (id: string, confirmed = false) => {
  const email = `${id.slice(-4)}@example.test`;
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token, "utf8").digest("hex");
  await runCommit("service_role", "select public.issue_signup_consent($1, $2, $3)", [hash, email, VERSION]);
  const hook = await runCommit("supabase_auth_admin", "select public.before_user_created_signup_consent($1::jsonb) as v", [
    JSON.stringify({ user: { id, email, user_metadata: { signup_consent_token: token } } }),
  ]);
  expect(hook[0]?.v).toEqual({});
  await exec(db, `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3::jsonb, ${confirmed ? "now()" : "null"})`, [
    id,
    email,
    JSON.stringify({ signup_consent_token: token }),
  ]);
};

beforeAll(async () => {
  db = await freshDb();
  for (const id of [U.NEW, U.OLD, U.REJ, U.ACTADM]) await consentSignup(id);
  await consentSignup(U.PRE, true);
  await exec(
    db,
    `insert into auth.users (id, raw_user_meta_data) values ('${U.ADM}', null);
     -- 기존 승인 대기: 기준 시각보다 앞선 프로필로 만든다.
     update public.profiles set created_at = (select enabled_at from private.member_auto_activation) - interval '1 day' where id = '${U.OLD}';
     update public.profiles set approval_status = 'rejected' where id = '${U.REJ}';
     update public.profiles set approval_status = 'approved' where id = '${U.ADM}';
     insert into public.role_assignments (user_id, role, granted_by) values
       ('${U.ADM}', 'admin', '${U.ADM}'), ('${U.ACTADM}', 'admin', '${U.ADM}');`,
  );
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("새 가입", () => {
  it("메일 미인증 가입은 pending이고 회원 판정 거짓", async () => {
    expect((await status(U.NEW))?.approval_status).toBe("pending");
    expect((await asMember(U.NEW, "select private.is_approved_member() as v")).rows[0]?.v).toBe(false);
  });

  it("가입 때 이미 인증된 행은 active로 시작한다", async () => {
    expect((await status(U.PRE))?.approval_status).toBe("active");
  });

  it("메일 인증 순간 pending → active, 바꾼 사람은 비움(시스템), 역할은 만들지 않는다", async () => {
    await confirm(U.NEW);
    expect(await status(U.NEW)).toEqual({ approval_status: "active", approval_changed_by: null });
    expect((await asMember(U.NEW, "select private.is_approved_member() as v")).rows[0]?.v).toBe(true);
    const roles = await run(db, null, null, "select count(*)::int as n from public.role_assignments where user_id = $1", [U.NEW]);
    expect(roles.rows[0]?.n).toBe(0);
  });
});

describe("보존", () => {
  it("기준 시각 이전의 기존 승인 대기 사용자는 인증해도 pending 그대로", async () => {
    await confirm(U.OLD);
    expect((await status(U.OLD))?.approval_status).toBe("pending");
  });

  it("반려된 새 가입은 인증해도 rejected 그대로", async () => {
    await confirm(U.REJ);
    expect((await status(U.REJ))?.approval_status).toBe("rejected");
  });

  it("정지된 회원은 인증 시각이 다시 바뀌어도(비웠다 채움 포함) 다시 활성되지 않는다", async () => {
    await exec(db, "update public.profiles set approval_status = 'suspended' where id = $1", [U.NEW]);
    await exec(db, "update auth.users set email_confirmed_at = now() + interval '1 minute' where id = $1", [U.NEW]);
    await exec(db, "update auth.users set email_confirmed_at = null where id = $1", [U.NEW]);
    await confirm(U.NEW);
    expect((await status(U.NEW))?.approval_status).toBe("suspended");
  });
});

describe("인증 시각 재변경", () => {
  it("관리자가 pending으로 되돌린 회원은 인증 시각만 다시 바뀌어도(이미 인증된 상태) 활성되지 않는다", async () => {
    await exec(db, "update public.profiles set approval_status = 'pending' where id = $1", [U.PRE]);
    await exec(db, "update auth.users set email_confirmed_at = now() + interval '1 hour' where id = $1", [U.PRE]);
    expect((await status(U.PRE))?.approval_status).toBe("pending");
  });
});

describe("관리자 경계", () => {
  it("active 회원에게 admin 역할이 있어도 관리자 판정은 거짓, 승인 관리자는 참", async () => {
    await confirm(U.ACTADM);
    expect((await status(U.ACTADM))?.approval_status).toBe("active");
    expect((await asMember(U.ACTADM, "select private.is_distribution_admin() as v")).rows[0]?.v).toBe(false);
    expect((await asMember(U.ADM, "select private.is_distribution_admin() as v")).rows[0]?.v).toBe(true);
  });

  it("배포 작업의 관리자 재검증(내부 보조 함수, 소유자로 직접 호출)도 active 관리자를 거부한다", async () => {
    // 이 함수는 service_role에도 실행 권한이 없는 내부 보조 함수라 소유자로 불러 조건만 본다.
    const r = await run(db, null, null, "select public.distribution_assert_admin_actor($1)", [U.ACTADM]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("42501");
    expect((await run(db, null, null, "select public.distribution_assert_admin_actor($1)", [U.ADM])).ok).toBe(true);
  });
});

describe("권한", () => {
  it("회원은 자기 승인 상태를 바꾸거나 역할을 넣을 수 없다", async () => {
    const up = await asMember(U.OLD, "update public.profiles set approval_status = 'active' where id = $1", [U.OLD]);
    expect(up.ok).toBe(false);
    expect(up.code).toBe("42501");
    const role = await asMember(U.OLD, "insert into public.role_assignments (user_id, role) values ($1, 'member')", [U.OLD]);
    expect(role.ok).toBe(false);
  });

  it("기준 시각 표와 활성화 함수는 회원·익명이 쓰지 못한다", async () => {
    for (const role of ["authenticated", "anon"] as const) {
      expect((await run(db, role, U.OLD, "select enabled_at from private.member_auto_activation")).ok).toBe(false);
      expect((await run(db, role, U.OLD, "update private.member_auto_activation set enabled_at = '2000-01-01'")).ok).toBe(false);
      expect((await run(db, role, U.OLD, "select private.activate_member_on_email_confirm()")).ok).toBe(false);
    }
  });

  it("상태 값은 다섯 가지뿐, 기준 시각은 한 행뿐", async () => {
    expect((await run(db, null, null, "update public.profiles set approval_status = 'member' where id = $1", [U.OLD])).code).toBe("23514");
    expect((await run(db, null, null, "insert into private.member_auto_activation (id) values (false)")).ok).toBe(false);
    expect((await run(db, null, null, "select count(*)::int as n from private.member_auto_activation")).rows[0]?.n).toBe(1);
  });
});
