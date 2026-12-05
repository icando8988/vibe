/**
 * 인스타 통합 로그인 migration(20261205120000) — 두 제약만 넓힘. 새 값은 받고, 기존 값은 그대로, 목록 밖은 거절, 권한은 그대로.
 * (CC-BACKEND-01 2026-12-05, Claude-IT12master msg_5824e70a3cbd·주인님 DB 승인 msg_2277aca0bdc8)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADM = "00000000-0000-4000-8000-0000000000c1";
const U = ["00000000-0000-4000-8000-0000000000c2", "00000000-0000-4000-8000-0000000000c3", "00000000-0000-4000-8000-0000000000c4", "00000000-0000-4000-8000-0000000000c5"];
const ENV = ["Y2lwaGVydGV4dA==", "AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAAAAAAAA=="] as const;
const save = (provider: string) =>
  `select * from public.distribution_save_operator_api_key('${ADM}', '${provider}', 1, 1, '${ENV[0]}', '${ENV[1]}', '${ENV[2]}')`;
const account = (user: string, method: string | null) =>
  method === null
    ? `insert into public.insta_accounts (user_id, ig_user_id, access_token) values ('${user}', '1784', 'enc:v1:sealed')`
    : `insert into public.insta_accounts (user_id, ig_user_id, access_token, auth_method, page_id, token_expires_at) values ('${user}', '1784', 'enc:v1:sealed', '${method}', null, null)`;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${ADM}'), ${U.map((u) => `('${u}')`).join(", ")};
     insert into public.profiles (id, display_name, approval_status) values ('${ADM}', 'adm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${ADM}', 'admin', '${ADM}');`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

describe("insta_accounts.auth_method", () => {
  it("unified_login 행(페이지 없음·만료 없음)이 저장되고 다시 읽힌다", async () => {
    // run()은 매번 되돌리므로 저장은 exec로 확정하고 다시 읽는다(실패하면 exec가 던짐)
    await exec(db, account(U[0]!, "unified_login"));
    const r = await run(db, "service_role", null, `select auth_method, page_id, token_expires_at from public.insta_accounts where user_id = '${U[0]}'`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows).toEqual([{ auth_method: "unified_login", page_id: null, token_expires_at: null }]);
  });
  it("기존 두 값과 기본값은 그대로", async () => {
    await exec(db, `${account(U[1]!, "facebook_login")}; ${account(U[2]!, "instagram_login")}; ${account(U[3]!, null)};`);
    const r = await run(db, "service_role", null, `select user_id, auth_method from public.insta_accounts where user_id in ('${U[1]}', '${U[2]}', '${U[3]}') order by user_id`);
    expect(r.rows.map((x) => x.auth_method)).toEqual(["facebook_login", "instagram_login", "facebook_login"]);
  });
  it("목록 밖 값은 거절(확정 저장된 행에 바꾸기 시도)", async () => {
    expect((await run(db, "service_role", null, `update public.insta_accounts set auth_method = 'unified_login' where user_id = '${U[3]}'`)).rowCount).toBe(1);
    for (const bad of ["unified", "Unified_login", "facebook", ""]) {
      expect((await run(db, "service_role", null, `update public.insta_accounts set auth_method = '${bad}' where user_id = '${U[3]}'`)).ok).toBe(false);
    }
  });
  it("앱 역할은 여전히 직접 쓸 수 없다", async () => {
    expect((await run(db, "authenticated", U[3]!, `update public.insta_accounts set auth_method = 'unified_login' where user_id = '${U[3]}'`)).ok).toBe(false);
  });
});

describe("운영자 키 저장소 provider", () => {
  it("instagram_unified_config_id는 service_role 저장 함수로 저장되고 기존 provider도 그대로", async () => {
    expect((await run(db, "service_role", ADM, save("instagram_unified_config_id"))).ok).toBe(true);
    for (const p of ["openai_api_key", "facebook_app_id", "facebook_app_secret", "cronjob_org_api_key"]) {
      expect((await run(db, "service_role", ADM, save(p))).ok).toBe(true);
    }
  });
  it("키트 이름·비슷한 이름은 거절, 앱 역할은 저장 불가", async () => {
    for (const bad of ["unified_config_id", "instagram_unified_config", "config_id"]) {
      expect((await run(db, "service_role", ADM, save(bad))).ok).toBe(false);
    }
    for (const role of ["anon", "authenticated"] as const) expect((await run(db, role, ADM, save("instagram_unified_config_id"))).ok).toBe(false);
  });
});
