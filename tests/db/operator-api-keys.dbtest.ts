/**
 * 운영자 API 키 저장소(20261203030000). 표 직접 접근 차단, 승인 관리자만, 목록에 암호문 없음, 감사 기록에 값 없음.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADM = "00000000-0000-4000-8000-0000000000a1";
const PADM = "00000000-0000-4000-8000-0000000000a2";
const MEM = "00000000-0000-4000-8000-0000000000a3";
const ENV = ["v1", 1, "Y2lwaGVydGV4dA==", "AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAAAAAAAA=="] as const;
const save = (actor: string, provider: string) =>
  `select * from public.distribution_save_operator_api_key('${actor}', '${provider}', 1, ${ENV[1]}, '${ENV[2]}', '${ENV[3]}', '${ENV[4]}')`;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${ADM}'), ('${PADM}'), ('${MEM}');
     insert into public.profiles (id, display_name, approval_status) values
       ('${ADM}', 'adm', 'approved'), ('${PADM}', 'padm', 'pending'), ('${MEM}', 'mem', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${ADM}', 'admin', '${ADM}'), ('${PADM}', 'admin', '${ADM}');`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

describe("운영자 API 키 저장소", () => {
  it.each(["anon", "authenticated", "service_role"] as const)("%s는 표를 직접 읽거나 쓸 수 없다", async (role) => {
    const sel = await run(db, role, ADM, "select * from public.distribution_operator_api_keys");
    expect(sel.ok).toBe(false);
    const ins = await run(db, role, ADM, `insert into public.distribution_operator_api_keys (provider, key_version, aad_version, ciphertext, nonce, auth_tag, created_by, updated_by) values ('openai_api_key', 1, 1, 'xxxx', '${ENV[3]}', '${ENV[4]}', '${ADM}', '${ADM}')`);
    expect(ins.ok).toBe(false);
  });

  it.each(["anon", "authenticated"] as const)("%s는 함수를 부를 수 없다", async (role) => {
    expect((await run(db, role, ADM, save(ADM, "openai_api_key"))).ok).toBe(false);
    expect((await run(db, role, ADM, `select * from public.distribution_list_operator_api_keys('${ADM}')`)).ok).toBe(false);
    expect((await run(db, role, ADM, `select * from public.distribution_read_operator_api_keys()`)).ok).toBe(false);
  });

  it("승인 관리자는 service_role로 저장하고, 목록에는 암호문이 없고, 감사 기록에는 값이 없다", async () => {
    await db.exec("begin");
    try {
      await db.exec("set local role service_role");
      const s = await db.query(save(ADM, "openai_api_key"));
      expect(s.rows).toHaveLength(1);
      await db.query(save(ADM, "openai_api_key")); // 덮어쓰기
      const list = await db.query(`select * from public.distribution_list_operator_api_keys('${ADM}')`);
      expect(list.rows).toHaveLength(1);
      expect(Object.keys(list.rows[0] as object).sort()).toEqual(["created_at", "provider", "updated_at"]);
      const read = await db.query(`select * from public.distribution_read_operator_api_keys()`);
      expect((read.rows[0] as { ciphertext: string }).ciphertext).toBe(ENV[2]);
      await db.exec("reset role");
      const audit = await db.query(`select action, target_id, detail from public.audit_events where target_type = 'operator_api_key' order by id`);
      expect(audit.rows).toEqual([
        { action: "operator_api_key.create", target_id: "openai_api_key", detail: null },
        { action: "operator_api_key.replace", target_id: "openai_api_key", detail: null },
      ]);
      await db.exec("set local role service_role");
      const del = await db.query(`select public.distribution_delete_operator_api_key('${ADM}', 'openai_api_key') as ok`);
      expect((del.rows[0] as { ok: boolean }).ok).toBe(true);
      const again = await db.query(`select public.distribution_delete_operator_api_key('${ADM}', 'openai_api_key') as ok`);
      expect((again.rows[0] as { ok: boolean }).ok).toBe(false);
    } finally {
      await db.exec("rollback");
    }
  });

  it.each([PADM, MEM, "00000000-0000-4000-8000-0000000000ff"])("승인 관리자가 아닌 %s는 거절된다", async (actor) => {
    const r = await run(db, "service_role", null, save(actor, "openai_api_key"));
    expect(r).toMatchObject({ ok: false, code: "42501" });
    const l = await run(db, "service_role", null, `select * from public.distribution_list_operator_api_keys('${actor}')`);
    expect(l).toMatchObject({ ok: false, code: "42501" });
  });

  it("허용 목록 밖 provider와 잘못된 봉투는 거절된다", async () => {
    expect((await run(db, "service_role", null, save(ADM, "anthropic"))).ok).toBe(false);
    const bad = await run(db, "service_role", null, `select * from public.distribution_save_operator_api_key('${ADM}', 'openai_api_key', 1, 1, 'xxxx', 'short', '${ENV[4]}')`);
    expect(bad.ok).toBe(false);
  });
});
