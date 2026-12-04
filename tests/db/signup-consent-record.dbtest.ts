/**
 * 가입 필수 동의 기록·훅 함수·활성화 조건(BE-SIGNUP-CONSENT-RECORD-20261202) — migration 20261204160100 실행 시험.
 * 대상: Supabase 대체 스텁 위 PostgreSQL(PGlite). GoTrue의 사용자 생성은 auth.users 삽입으로,
 * 메일 인증은 email_confirmed_at 갱신으로, 훅 호출은 supabase_auth_admin 역할의 함수 호출로 흉내 낸다.
 * 고정 UUID는 시험용 가짜 식별자다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const OK = { signup_consent: { age: true, terms: true, privacy: true, version: "draft-20261204" } };
const U = {
  WITH: "00000000-0000-4000-8000-0000000000c1", // 동의 있음, 미인증 → 인증
  WITHOUT: "00000000-0000-4000-8000-0000000000c2", // 동의 없음(훅이 꺼졌을 때 직접 API 가입)
  PRE_OK: "00000000-0000-4000-8000-0000000000c3", // 가입 때 이미 인증 + 동의
  PRE_NO: "00000000-0000-4000-8000-0000000000c4", // 가입 때 이미 인증, 동의 없음
  FAKE: "00000000-0000-4000-8000-0000000000c5", // 동의 값이 글자 "true"
  DEL: "00000000-0000-4000-8000-0000000000c6", // 계정 삭제 확인용
} as const;

let db: Db;
const hook = async (userMetadata: unknown) => {
  const r = await run(db, "supabase_auth_admin", null, "select public.before_user_created_signup_consent($1::jsonb) as v", [
    JSON.stringify({ metadata: { name: "before-user-created" }, user: { id: "x", user_metadata: userMetadata } }),
  ]);
  expect(r.ok).toBe(true);
  return r.rows[0]?.v as Record<string, unknown>;
};
const statusOf = async (id: string) =>
  ((await run(db, null, null, "select approval_status from public.profiles where id = $1", [id])).rows[0] as { approval_status: string } | undefined)
    ?.approval_status;
const consentOf = async (id: string) =>
  (await run(db, null, null, "select version, items from private.signup_consents where user_id = $1", [id])).rows[0] as
    | { version: string; items: Record<string, boolean> }
    | undefined;
const addUser = (id: string, meta: unknown, confirmed = false) =>
  exec(db, `insert into auth.users (id, raw_user_meta_data, email_confirmed_at) values ($1, $2::jsonb, ${confirmed ? "now()" : "null"})`, [
    id,
    meta === undefined ? null : JSON.stringify(meta),
  ]);
const confirm = (id: string) => exec(db, "update auth.users set email_confirmed_at = now() where id = $1", [id]);

beforeAll(async () => {
  db = await freshDb();
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("Before User Created 훅 함수", () => {
  it("세 항목 모두 JSON true와 판 글자가 있으면 통과({})", async () => {
    expect(await hook(OK)).toEqual({});
    expect(await hook({ ...OK, other: 1 })).toEqual({});
  });

  it.each([
    ["메타데이터 없음", undefined],
    ["빈 객체", {}],
    ["동의 객체 아님", { signup_consent: "yes" }],
    ["항목 하나 빠짐", { signup_consent: { age: true, terms: true, version: "v1" } }],
    ["항목 거짓", { signup_consent: { age: true, terms: true, privacy: false, version: "v1" } }],
    ["글자 true", { signup_consent: { age: "true", terms: true, privacy: true, version: "v1" } }],
    ["숫자 1", { signup_consent: { age: 1, terms: true, privacy: true, version: "v1" } }],
    ["판 없음", { signup_consent: { age: true, terms: true, privacy: true } }],
    ["판 빈칸", { signup_consent: { age: true, terms: true, privacy: true, version: "   " } }],
    ["판 숫자", { signup_consent: { age: true, terms: true, privacy: true, version: 1 } }],
    ["판 41자", { signup_consent: { age: true, terms: true, privacy: true, version: "v".repeat(41) } }],
  ])("%s → 400 오류로 거부", async (_name, meta) => {
    expect(await hook(meta)).toEqual({ error: { http_code: 400, message: "signup_consent_required" } });
  });

  it("훅 함수는 supabase_auth_admin만 실행, 회원·익명·service_role은 불가", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      const r = await run(db, role, null, "select public.before_user_created_signup_consent('{}'::jsonb)");
      expect(r.ok).toBe(false);
      expect(r.code).toBe("42501");
    }
    // 안쪽 판정 함수가 따로 막아도 바깥 함수 권한표 자체를 고정한다.
    const priv = await run(db, null, null,
      "select r as role, has_function_privilege(r, 'public.before_user_created_signup_consent(jsonb)', 'execute') as ok from unnest(array['anon','authenticated','service_role','supabase_auth_admin']) r");
    expect(Object.fromEntries(priv.rows.map((x) => [(x as { role: string }).role, (x as { ok: boolean }).ok]))).toEqual({
      anon: false, authenticated: false, service_role: false, supabase_auth_admin: true,
    });
  });
});

describe("생성 순간 동의 기록과 활성화", () => {
  it("동의 있는 가입: 기록 생기고 pending, 메일 인증 뒤 active", async () => {
    await addUser(U.WITH, OK);
    expect(await consentOf(U.WITH)).toEqual({ version: "draft-20261204", items: { age: true, terms: true, privacy: true } });
    expect(await statusOf(U.WITH)).toBe("pending");
    await confirm(U.WITH);
    expect(await statusOf(U.WITH)).toBe("active");
  });

  it("동의 없는 가입(훅이 꺼진 경우): 기록 없음, 메일 인증해도 pending", async () => {
    await addUser(U.WITHOUT, undefined);
    expect(await consentOf(U.WITHOUT)).toBeUndefined();
    await confirm(U.WITHOUT);
    expect(await statusOf(U.WITHOUT)).toBe("pending");
  });

  it("글자 true 같은 가짜 동의는 기록하지 않고 활성화도 없다", async () => {
    await addUser(U.FAKE, { signup_consent: { age: "true", terms: "true", privacy: "true", version: "v1" } });
    expect(await consentOf(U.FAKE)).toBeUndefined();
    await confirm(U.FAKE);
    expect(await statusOf(U.FAKE)).toBe("pending");
  });

  it("가입 때 이미 인증: 동의 있으면 active, 없으면 pending", async () => {
    await addUser(U.PRE_OK, OK, true);
    await addUser(U.PRE_NO, undefined, true);
    expect(await statusOf(U.PRE_OK)).toBe("active");
    expect(await statusOf(U.PRE_NO)).toBe("pending");
  });

  it("가입 뒤 메타데이터를 동의 값으로 바꿔도 기록이 생기거나 활성되지 않는다", async () => {
    await exec(db, "update auth.users set raw_user_meta_data = $2::jsonb where id = $1", [U.WITHOUT, JSON.stringify(OK)]);
    expect(await consentOf(U.WITHOUT)).toBeUndefined();
    expect(await statusOf(U.WITHOUT)).toBe("pending");
  });
});

describe("기록 보호", () => {
  it("회원·익명·service_role은 동의 기록을 읽거나 쓰지 못한다", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect((await run(db, role, U.WITH, "select * from private.signup_consents")).ok).toBe(false);
      expect((await run(db, role, U.WITH, "insert into private.signup_consents (user_id, version, items) values ($1, 'v', '{}')", [U.WITHOUT])).ok).toBe(false);
    }
  });

  it("소유자도 기록을 고칠 수 없다(추가만)", async () => {
    const r = await run(db, null, null, "update private.signup_consents set version = 'forged' where user_id = $1", [U.WITH]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("42501");
    expect((await consentOf(U.WITH))?.version).toBe("draft-20261204");
  });

  it("계정이 지워지면 동의 기록도 함께 지워진다", async () => {
    await addUser(U.DEL, OK);
    expect(await consentOf(U.DEL)).toBeDefined();
    await exec(db, "delete from public.profiles where id = $1", [U.DEL]);
    await exec(db, "delete from auth.users where id = $1", [U.DEL]);
    expect(await consentOf(U.DEL)).toBeUndefined();
  });

  it("동의 판정 함수는 회원·익명이 직접 부를 수 없다", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect((await run(db, role, null, "select private.signup_consent_from_meta('{}'::jsonb)")).ok).toBe(false);
    }
  });
});
