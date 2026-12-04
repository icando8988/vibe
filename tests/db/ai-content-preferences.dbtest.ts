/**
 * 글 생성 AI 선택 저장(20261204120003). 표 직접 접근 차단, 승인 관리자만, 칸 이름·값 모양 제약, 감사 기록.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADM = "00000000-0000-4000-8000-0000000000b1";
const PADM = "00000000-0000-4000-8000-0000000000b2";
const MEM = "00000000-0000-4000-8000-0000000000b3";
const save = (actor: string, key: string, value: string) => `select * from public.distribution_save_ai_preference('${actor}', '${key}', '${value}')`;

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

describe("AI 선택 저장", () => {
  it.each(["anon", "authenticated", "service_role"] as const)("%s는 표를 직접 읽거나 쓸 수 없다", async (role) => {
    expect((await run(db, role, ADM, "select * from public.distribution_ai_preferences")).ok).toBe(false);
    const ins = await run(db, role, ADM, `insert into public.distribution_ai_preferences (pref_key, pref_value, updated_by) values ('content_provider', 'openai', '${ADM}')`);
    expect(ins.ok).toBe(false);
  });

  it.each(["anon", "authenticated"] as const)("%s는 함수를 부를 수 없다", async (role) => {
    expect((await run(db, role, ADM, save(ADM, "content_provider", "openai"))).ok).toBe(false);
    expect((await run(db, role, ADM, `select * from public.distribution_list_ai_preferences('${ADM}')`)).ok).toBe(false);
  });

  it("승인 관리자는 저장·덮어쓰기·목록, 감사 기록에 칸과 값", async () => {
    await db.exec("begin");
    try {
      await db.exec("set local role service_role");
      expect((await db.query(save(ADM, "content_provider", "anthropic"))).rows).toHaveLength(1);
      await db.query(save(ADM, "content_provider", "gemini"));
      await db.query(save(ADM, "model_gemini", "gemini-3.8-flash"));
      const list = await db.query(`select pref_key, pref_value from public.distribution_list_ai_preferences('${ADM}')`);
      expect(list.rows).toEqual([
        { pref_key: "content_provider", pref_value: "gemini" },
        { pref_key: "model_gemini", pref_value: "gemini-3.8-flash" },
      ]);
      await db.exec("reset role");
      const audit = await db.query(`select action, target_id, detail from public.audit_events where target_type = 'ai_preference' order by id`);
      expect(audit.rows).toEqual([
        { action: "ai_preference.save", target_id: "content_provider", detail: { value: "anthropic" } },
        { action: "ai_preference.save", target_id: "content_provider", detail: { value: "gemini" } },
        { action: "ai_preference.save", target_id: "model_gemini", detail: { value: "gemini-3.8-flash" } },
      ]);
    } finally {
      await db.exec("rollback");
    }
  });

  it.each([PADM, MEM, "00000000-0000-4000-8000-0000000000ff"])("승인 관리자가 아닌 %s는 거절된다", async (actor) => {
    expect(await run(db, "service_role", null, save(actor, "content_provider", "openai"))).toMatchObject({ ok: false, code: "42501" });
    expect(await run(db, "service_role", null, `select * from public.distribution_list_ai_preferences('${actor}')`)).toMatchObject({ ok: false, code: "42501" });
  });

  it.each([
    ["api_key", "openai"],
    ["content_provider", "mistral"],
    ["model_openai", "gpt 4o"],
    ["model_openai", ""],
    ["image_model", "-x"],
    ["model_openai", "a".repeat(101)],
  ])("허용 밖 칸·값(%s = %s)은 거절된다", async (key, value) => {
    expect((await run(db, "service_role", null, save(ADM, key, value))).ok).toBe(false);
  });

  it("null 값은 거절된다", async () => {
    expect((await run(db, "service_role", null, `select * from public.distribution_save_ai_preference('${ADM}', 'content_provider', null)`)).ok).toBe(false);
  });
});
