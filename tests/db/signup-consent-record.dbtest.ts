/**
 * 가입 필수 동의 — 서버 발급 일회용 근거·훅 사용 처리·생성 순간 기록·활성화 조건(묶음 C R3) — migration 20261204160100 실행 시험.
 * 대상: Supabase 대체 스텁 위 PostgreSQL(PGlite). GoTrue의 사용자 생성은 auth.users 삽입으로,
 * 메일 인증은 email_confirmed_at 갱신으로, 훅 호출은 supabase_auth_admin 역할의 함수 호출로,
 * 앱 서버 발급은 service_role 역할의 RPC 호출로 흉내 낸다. 고정 UUID·이메일·근거는 시험용 가짜 값이다.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const VERSION = "draft-20261204";
const DENY = { error: { http_code: 400, message: "signup_consent_required" } };
const U = {
  OK: "00000000-0000-4000-8000-0000000000c1", // 정상: 발급 → 훅 → 가입 → 인증
  PRE: "00000000-0000-4000-8000-0000000000c2", // 정상, 가입 때 이미 인증
  FORGED: "00000000-0000-4000-8000-0000000000c3", // R2 모양 표시값만(훅 없이 직접 가입)
  HOOKOFF: "00000000-0000-4000-8000-0000000000c4", // 근거는 있으나 훅이 꺼져 사용 처리 안 됨
  OTHERMAIL: "00000000-0000-4000-8000-0000000000c5", // 사용된 근거, 다른 이메일로 생성
  REUSE: "00000000-0000-4000-8000-0000000000c6", // 앞 회원이 쓴 근거를 다시 실음
  LATE: "00000000-0000-4000-8000-0000000000c7", // 가입 뒤 메타데이터를 근거로 바꿈
  DEL: "00000000-0000-4000-8000-0000000000c8", // 계정 삭제 확인용
} as const;

let db: Db;
const newToken = () => {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token, "utf8").digest("hex") };
};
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
const issue = async (email: string, version = VERSION) => {
  const t = newToken();
  await runCommit("service_role", "select public.issue_signup_consent($1, $2, $3)", [t.hash, email, version]);
  return t;
};
const hook = async (event: unknown) =>
  (await runCommit("supabase_auth_admin", "select public.before_user_created_signup_consent($1::jsonb) as v", [JSON.stringify(event)]))[0]?.v;
const hookFor = (email: unknown, token: unknown) => hook({ metadata: { name: "before-user-created" }, user: { id: "x", email, user_metadata: { signup_consent_token: token } } });
const addUser = (id: string, email: string | null, meta: unknown, confirmed = false) =>
  exec(db, `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3::jsonb, ${confirmed ? "now()" : "null"})`, [
    id,
    email,
    meta === undefined ? null : JSON.stringify(meta),
  ]);
const confirm = (id: string) => exec(db, "update auth.users set email_confirmed_at = now() where id = $1", [id]);
const statusOf = async (id: string) =>
  ((await run(db, null, null, "select approval_status from public.profiles where id = $1", [id])).rows[0] as { approval_status: string } | undefined)
    ?.approval_status;
const consentOf = async (id: string) =>
  (await run(db, null, null, "select version, items from private.signup_consents where user_id = $1", [id])).rows[0] as
    | { version: string; items: Record<string, boolean> }
    | undefined;
const tokenRow = async (hash: string) =>
  (await run(db, null, null, "select consumed_at is not null as used, user_id from private.signup_consent_tokens where token_hash = $1", [hash])).rows[0] as
    | { used: boolean; user_id: string | null }
    | undefined;

beforeAll(async () => {
  db = await freshDb();
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("근거 발급(서버 키 전용)", () => {
  it("service_role만 발급하고, 표에는 근거·이메일 원문 없이 해시만 남는다", async () => {
    const t = await issue("  Issue@Example.TEST ");
    const row = (await run(db, null, null, "select * from private.signup_consent_tokens where token_hash = $1", [t.hash])).rows[0] as Record<string, unknown>;
    expect(row.email_hash).toBe(createHash("sha256").update("issue@example.test", "utf8").digest("hex"));
    expect(row.version).toBe(VERSION);
    expect(JSON.stringify(row)).not.toContain(t.token);
    expect(JSON.stringify(row)).not.toMatch(/example/i);
    const life = (await run(db, null, null, "select extract(epoch from expires_at - issued_at)::int as s from private.signup_consent_tokens where token_hash = $1", [t.hash])).rows[0] as { s: number };
    expect(life.s).toBe(900);
  });

  it("회원·익명은 발급 함수를 부를 수 없다", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      const r = await run(db, role, null, "select public.issue_signup_consent($1, 'a@example.test', $2)", [newToken().hash, VERSION]);
      expect(r.ok).toBe(false);
      expect(r.code).toBe("42501");
    }
  });

  it.each([
    ["해시 모양 아님", "zz", "a@example.test", VERSION],
    ["대문자 해시", "A".repeat(64), "a@example.test", VERSION],
    ["이메일 없음", "a".repeat(64), "   ", VERSION],
    ["골뱅이 없음", "b".repeat(64), "example.test", VERSION],
    ["판 다름", "c".repeat(64), "a@example.test", "draft-20261202"],
    ["판 없음", "d".repeat(64), "a@example.test", null],
  ])("%s → 22023 거절", async (_n, hash, email, version) => {
    const r = await run(db, "service_role", null, "select public.issue_signup_consent($1, $2, $3)", [hash, email, version]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("22023");
  });

  it("같은 해시는 두 번 발급되지 않는다", async () => {
    const t = await issue("dup@example.test");
    const r = await run(db, "service_role", null, "select public.issue_signup_consent($1, 'dup@example.test', $2)", [t.hash, VERSION]);
    expect(r.ok).toBe(false);
  });
});

describe("Before User Created 훅: 근거 검사와 한 번만 사용", () => {
  it("발급받은 근거·같은 이메일이면 통과하고 그 자리에서 사용 처리, 두 번째는 거절(재사용)", async () => {
    const t = await issue("hook@example.test");
    expect(await hookFor("HOOK@example.test", t.token)).toEqual({});
    expect((await tokenRow(t.hash))?.used).toBe(true);
    expect(await hookFor("hook@example.test", t.token)).toEqual(DENY);
  });

  it("다른 이메일이면 거절하고 근거는 쓰지 않은 채로 남는다", async () => {
    const t = await issue("owner@example.test");
    expect(await hookFor("someone@example.test", t.token)).toEqual(DENY);
    expect((await tokenRow(t.hash))?.used).toBe(false);
  });

  it("만료된 근거는 거절", async () => {
    const t = await issue("late@example.test");
    await exec(db, "update private.signup_consent_tokens set issued_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where token_hash = $1", [t.hash]);
    expect(await hookFor("late@example.test", t.token)).toEqual(DENY);
  });

  it("판이 현재 판과 다른 근거는 거절(예전 판으로 저장된 행)", async () => {
    const t = newToken();
    await exec(
      db,
      "insert into private.signup_consent_tokens (token_hash, email_hash, version, expires_at) values ($1, private.signup_consent_hash('old@example.test'), 'draft-20261202', now() + interval '10 minutes')",
      [t.hash],
    );
    expect(await hookFor("old@example.test", t.token)).toEqual(DENY);
  });

  it("발급하지 않은 근거(모양은 맞음)는 거절", async () => {
    expect(await hookFor("x@example.test", newToken().token)).toEqual(DENY);
  });

  it.each([
    ["메타데이터 없음", { user: { email: "a@example.test" } }],
    ["메타데이터가 글자", { user: { email: "a@example.test", user_metadata: "x" } }],
    ["근거가 숫자", { user: { email: "a@example.test", user_metadata: { signup_consent_token: 1 } } }],
    ["근거 모양 아님", { user: { email: "a@example.test", user_metadata: { signup_consent_token: "short" } } }],
    ["이메일 없음", { user: { user_metadata: { signup_consent_token: "a".repeat(43) } } }],
    ["R2 모양 표시값만", { user: { email: "a@example.test", user_metadata: { signup_consent: { age: true, terms: true, privacy: true, version: VERSION } } } }],
    ["빈 사건", {}],
  ])("%s → 400 거절", async (_n, event) => {
    expect(await hook(event)).toEqual(DENY);
  });

  it("훅 함수·사용 처리 함수는 supabase_auth_admin만 실행", async () => {
    const priv = await run(db, null, null,
      `select r as role,
              has_function_privilege(r, 'public.before_user_created_signup_consent(jsonb)', 'execute') as hook,
              has_function_privilege(r, 'private.consume_signup_consent(text, text)', 'execute') as consume,
              has_function_privilege(r, 'public.issue_signup_consent(text, text, text)', 'execute') as issue
         from unnest(array['anon','authenticated','service_role','supabase_auth_admin']) r`);
    expect(Object.fromEntries(priv.rows.map((x) => [x.role, [x.hook, x.consume, x.issue]]))).toEqual({
      anon: [false, false, false],
      authenticated: [false, false, false],
      service_role: [false, false, true],
      supabase_auth_admin: [true, true, false],
    });
  });
});

describe("생성 순간 연결·기록과 활성화", () => {
  it("발급 → 훅 → 가입: 근거가 회원에 연결되고 기록 생김, pending → 인증 뒤 active", async () => {
    const t = await issue("ok@example.test");
    expect(await hookFor("ok@example.test", t.token)).toEqual({});
    await addUser(U.OK, "ok@example.test", { signup_consent_token: t.token });
    expect(await tokenRow(t.hash)).toEqual({ used: true, user_id: U.OK });
    expect(await consentOf(U.OK)).toEqual({ version: VERSION, items: { age: true, terms: true, privacy: true } });
    expect(await statusOf(U.OK)).toBe("pending");
    await confirm(U.OK);
    expect(await statusOf(U.OK)).toBe("active");
  });

  it("가입 때 이미 인증 + 사용된 근거 → active로 시작", async () => {
    const t = await issue("pre@example.test");
    expect(await hookFor("pre@example.test", t.token)).toEqual({});
    await addUser(U.PRE, "pre@example.test", { signup_consent_token: t.token }, true);
    expect(await statusOf(U.PRE)).toBe("active");
  });

  it("반례: R2 모양 표시값만 넣은 직접 가입은 기록 없음, 인증해도 pending", async () => {
    await addUser(U.FORGED, "forged@example.test", { signup_consent: { age: true, terms: true, privacy: true, version: VERSION } });
    expect(await consentOf(U.FORGED)).toBeUndefined();
    await confirm(U.FORGED);
    expect(await statusOf(U.FORGED)).toBe("pending");
  });

  it("반례: 훅이 꺼져 근거가 사용 처리되지 않으면 발급받은 근거가 있어도 연결·기록·활성 없음", async () => {
    const t = await issue("off@example.test");
    await addUser(U.HOOKOFF, "off@example.test", { signup_consent_token: t.token }, true);
    expect(await tokenRow(t.hash)).toEqual({ used: false, user_id: null });
    expect(await consentOf(U.HOOKOFF)).toBeUndefined();
    expect(await statusOf(U.HOOKOFF)).toBe("pending");
  });

  it("반례: 사용된 근거라도 다른 이메일 계정에는 연결되지 않는다", async () => {
    const t = await issue("mine@example.test");
    expect(await hookFor("mine@example.test", t.token)).toEqual({});
    await addUser(U.OTHERMAIL, "other@example.test", { signup_consent_token: t.token }, true);
    expect(await tokenRow(t.hash)).toEqual({ used: true, user_id: null });
    expect(await statusOf(U.OTHERMAIL)).toBe("pending");
  });

  it("반례: 이미 다른 회원에 연결된 근거를 다시 실은 계정은 연결·활성 없음", async () => {
    const used = (await run(db, null, null, "select raw_user_meta_data ->> 'signup_consent_token' as t from auth.users where id = $1", [U.OK])).rows[0] as { t: string };
    await addUser(U.REUSE, "ok@example.test", { signup_consent_token: used.t }, true);
    expect(await consentOf(U.REUSE)).toBeUndefined();
    expect(await statusOf(U.REUSE)).toBe("pending");
  });

  it("반례: 훅이 쓴 지 15분 지난 근거는 연결하지 않는다", async () => {
    const t = await issue("slow@example.test");
    expect(await hookFor("slow@example.test", t.token)).toEqual({});
    await exec(db, "update private.signup_consent_tokens set issued_at = now() - interval '25 minutes', expires_at = now() - interval '10 minutes', consumed_at = now() - interval '16 minutes' where token_hash = $1", [t.hash]);
    const id = "00000000-0000-4000-8000-0000000000c9";
    await addUser(id, "slow@example.test", { signup_consent_token: t.token }, true);
    expect(await statusOf(id)).toBe("pending");
  });

  it("반례: 가입 뒤 메타데이터를 사용된 근거로 바꿔도 기록·활성 없음", async () => {
    await addUser(U.LATE, "latecomer@example.test", undefined);
    const t = await issue("latecomer@example.test");
    expect(await hookFor("latecomer@example.test", t.token)).toEqual({});
    await exec(db, "update auth.users set raw_user_meta_data = $2::jsonb where id = $1", [U.LATE, JSON.stringify({ signup_consent_token: t.token })]);
    await confirm(U.LATE);
    expect(await consentOf(U.LATE)).toBeUndefined();
    expect(await statusOf(U.LATE)).toBe("pending");
  });
});

describe("근거·기록 보호", () => {
  it("회원·익명·service_role은 근거 표와 동의 기록을 읽거나 쓰지 못한다", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect((await run(db, role, U.OK, "select * from private.signup_consent_tokens")).ok).toBe(false);
      expect((await run(db, role, U.OK, "update private.signup_consent_tokens set consumed_at = null")).ok).toBe(false);
      expect((await run(db, role, U.OK, "select * from private.signup_consents")).ok).toBe(false);
      expect((await run(db, role, U.OK, "insert into private.signup_consents (user_id, version, items) values ($1, 'v', '{}')", [U.FORGED])).ok).toBe(false);
    }
  });

  it("소유자도 동의 기록을 고칠 수 없다(추가만)", async () => {
    const r = await run(db, null, null, "update private.signup_consents set version = 'forged' where user_id = $1", [U.OK]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("42501");
    expect((await consentOf(U.OK))?.version).toBe(VERSION);
  });

  it("계정이 지워지면 연결된 근거와 동의 기록도 함께 지워진다", async () => {
    const t = await issue("del@example.test");
    expect(await hookFor("del@example.test", t.token)).toEqual({});
    await addUser(U.DEL, "del@example.test", { signup_consent_token: t.token });
    expect(await consentOf(U.DEL)).toBeDefined();
    await exec(db, "delete from public.profiles where id = $1", [U.DEL]);
    await exec(db, "delete from auth.users where id = $1", [U.DEL]);
    expect(await consentOf(U.DEL)).toBeUndefined();
    expect(await tokenRow(t.hash)).toBeUndefined();
  });

  it("판·해시 보조 함수는 회원·익명이 직접 부를 수 없다", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect((await run(db, role, null, "select private.signup_consent_version()")).ok).toBe(false);
      expect((await run(db, role, null, "select private.signup_consent_hash('x')")).ok).toBe(false);
    }
  });
});
