/**
 * 키 저장소 provider 확장(20261204120001). 키트 세 개가 쓰는 10종은 저장되고, 목록 밖은 여전히 거절, 권한은 그대로.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADM = "00000000-0000-4000-8000-0000000000b1";
const ENV = ["Y2lwaGVydGV4dA==", "AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAAAAAAAA=="] as const;
const save = (provider: string) =>
  `select * from public.distribution_save_operator_api_key('${ADM}', '${provider}', 1, 1, '${ENV[0]}', '${ENV[1]}', '${ENV[2]}')`;
const NEW = [
  "gemini_api_key", "perplexity_api_key", "anthropic_api_key", "apify_api_key", "youtube_api_key",
  "pixabay_api_key", "pexels_api_key", "cronjob_org_api_key", "facebook_app_id", "facebook_app_secret",
];

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${ADM}');
     insert into public.profiles (id, display_name, approval_status) values ('${ADM}', 'adm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${ADM}', 'admin', '${ADM}');`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

describe("키 저장소 provider 확장", () => {
  it.each(NEW)("%s는 service_role 저장 함수로 저장된다", async (p) => {
    const r = await run(db, "service_role", ADM, save(p));
    expect(r.ok).toBe(true);
  });

  it("기존 provider도 그대로 저장되고, 목록 밖·옛 키트 이름은 거절된다", async () => {
    expect((await run(db, "service_role", ADM, save("openai_api_key"))).ok).toBe(true);
    for (const bad of ["gemini", "openai", "meta_app_id", "user_api_keys", "naver_client_id", ""]) {
      expect((await run(db, "service_role", ADM, save(bad))).ok).toBe(false);
    }
  });

  it("앱 역할은 여전히 새 provider도 저장할 수 없다", async () => {
    for (const role of ["anon", "authenticated"] as const) expect((await run(db, role, ADM, save("gemini_api_key"))).ok).toBe(false);
  });
});
