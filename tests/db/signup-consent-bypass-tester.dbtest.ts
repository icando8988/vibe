/**
 * Tester 독립 반례: 동의 표시값만으로 회원이 active가 되는지(R2 우회 재현, R3에서는 막혀야 함).
 * 공개 키 직접 signUp = 훅을 거치지 않은 auth.users 삽입으로 흉내 낸다. 고정 UUID는 가짜.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const FORGED = { signup_consent: { age: true, terms: true, privacy: true, version: "draft-20261204" } };
const A = "00000000-0000-4000-8000-0000000000e1";
const B = "00000000-0000-4000-8000-0000000000e2";
let db: Db;
const status = async (id: string) =>
  ((await run(db, null, null, "select approval_status from public.profiles where id = $1", [id])).rows[0] as { approval_status: string } | undefined)?.approval_status;
const consents = async (id: string) =>
  (await run(db, null, null, "select count(*)::int as n from private.signup_consents where user_id = $1", [id])).rows[0] as { n: number };

beforeAll(async () => { db = await freshDb(); }, 120_000);
afterAll(async () => { await db?.close(); });

describe("반례: 표시값만 넣은 직접 가입", () => {
  it("1. 훅 없이 표시값만 넣고 가입 뒤 인증 → active가 되면 안 된다", async () => {
    await exec(db, "insert into auth.users (id, raw_user_meta_data, email_confirmed_at) values ($1, $2::jsonb, null)", [A, JSON.stringify(FORGED)]);
    await exec(db, "update auth.users set email_confirmed_at = now() where id = $1", [A]);
    expect(await status(A)).not.toBe("active");
  });
  it("6. 가입 때 이미 인증된 상태로 표시값만 넣음 → active가 되면 안 된다", async () => {
    await exec(db, "insert into auth.users (id, raw_user_meta_data, email_confirmed_at) values ($1, $2::jsonb, now())", [B, JSON.stringify(FORGED)]);
    expect(await status(B)).not.toBe("active");
  });
  it("동의 기록이 표시값만으로 생기면 안 된다", async () => {
    expect((await consents(A)).n + (await consents(B)).n).toBe(0);
  });
});
