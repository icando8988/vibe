import { describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

vi.mock("server-only", () => ({}));

const { parseKeyring } = await import("@/server/distribution/connections/crypto");
const { loadNewsblurKeyring, sealNewsblurPassword, openNewsblurPassword } = await import(
  "@/app/admin/automation/blog/_utils/newsblurSecret"
);

const keyringOf = (raw: string) => {
  const r = parseKeyring(raw);
  if (r.status !== "ok") throw new Error("시험 키 형식 오류");
  return r.keyring;
};
const KR = keyringOf(`v3:${randomBytes(32).toString("base64")}`);
const USER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const SECRET = "fixture-only-not-a-real-password";

describe("NewsBlur 비밀번호는 봉투로만 저장한다(평문 금지)", () => {
  it("봉인한 값에는 평문이 없고, 같은 회원·아이디로만 열린다", () => {
    const env = sealNewsblurPassword(KR, USER, "reader", SECRET);
    expect(JSON.stringify(env)).not.toContain(SECRET);
    expect(env.keyVersion).toBe(3);
    expect(openNewsblurPassword(KR, USER, "reader", env)).toBe(SECRET);
  });

  it("다른 회원·다른 아이디·변조·다른 키·모양 틀림은 열리지 않는다(null)", () => {
    const env = sealNewsblurPassword(KR, USER, "reader", SECRET);
    expect(openNewsblurPassword(KR, OTHER, "reader", env)).toBeNull();
    expect(openNewsblurPassword(KR, USER, "someone", env)).toBeNull();
    const ct = Buffer.from(env.ciphertext, "base64");
    ct[0] = (ct[0] ?? 0) ^ 1;
    expect(openNewsblurPassword(KR, USER, "reader", { ...env, ciphertext: ct.toString("base64") })).toBeNull();
    expect(openNewsblurPassword(keyringOf(`v3:${randomBytes(32).toString("base64")}`), USER, "reader", env)).toBeNull();
    for (const bad of [null, "text", {}, { ...env, aadVersion: 2 }, { ...env, nonce: 1 }]) {
      expect(openNewsblurPassword(KR, USER, "reader", bad)).toBeNull();
    }
  });

  it("서버 키가 없거나 형식이 틀리면 키 고리를 만들지 않는다", () => {
    expect(loadNewsblurKeyring({})).toBeNull();
    expect(loadNewsblurKeyring({ DISTRIBUTION_TOKEN_KEY: "bad" })).toBeNull();
    expect(loadNewsblurKeyring({ DISTRIBUTION_TOKEN_KEY: `v1:${randomBytes(32).toString("base64")}` })).not.toBeNull();
  });

  it("표와 세 경로에 평문 비밀번호 칸이 남지 않는다", () => {
    const mig = readFileSync("supabase/migrations/20261204122001_kit_blog_schema.sql", "utf8");
    expect(mig).not.toMatch(/^\s*password\s+text/m);
    expect(mig).toMatch(/password_envelope jsonb not null/);
    expect(mig).not.toMatch(/blog_newsblur_accounts[^;]*to authenticated/);
    expect(mig).not.toMatch(/create policy blog_newsblur_accounts/);
    for (const p of [
      "src/app/api/automation/blog/newsblur-account/route.ts",
      "src/app/api/automation/blog/newsblur-account/feeds/route.ts",
      "src/app/api/automation/blog/candidates/rss/route.ts",
    ]) {
      const src = readFileSync(p, "utf8");
      expect(src).not.toMatch(/select\('username, password'\)/);
      expect(src).not.toMatch(/account\.password\b/);
      expect(src).not.toMatch(/username, password \}/);
    }
  });
});

describe("migration은 시험용 DB에서도 돌아간다(저장소는 운영 전용)", () => {
  const code = (sql: string) => sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("migration에는 storage 문장이 없고, APPLY에는 migration 전체 + 저장소 부분이 있다", () => {
    const mig = readFileSync("supabase/migrations/20261204122001_kit_blog_schema.sql", "utf8");
    const apply = readFileSync("supabase/operations/blog-v107/APPLY.sql", "utf8");
    expect(code(mig)).not.toMatch(/storage\./);
    expect(apply.startsWith(mig)).toBe(true);
    expect(code(apply.slice(mig.length))).toMatch(/insert into storage\.buckets[\s\S]*blog-post-images/);
    expect((code(apply).match(/create policy blog_post_images_/g) ?? []).length).toBe(4);
  });
});

describe("키트 원본 루트 주소가 남지 않는다(모두 /admin/automation/blog 아래)", () => {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  const NAMES = "write|posts|dashboard|register|guide|candidates|topics|my-posts|settings|docs|extension-connect|auth|signup|community|changelog|privacy";
  const re = new RegExp(`(["'\`(])/(${NAMES})(?=[/"'\`?#$)]|$)`);

  it("화면·API·확장 코드의 주소", () => {
    const left: string[] = [];
    for (const root of ["src/app/admin/automation/blog", "src/app/api/automation/blog", "extension/blog-kit"]) {
      for (const f of walk(root)) {
        if (!/\.(tsx?|js|mjs|json|html)$/.test(f)) continue;
        readFileSync(f, "utf8").split("\n").forEach((l, i) => {
          const t = l.trim();
          if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return;
          if (re.test(l)) left.push(`${f}:${i + 1}`);
        });
      }
    }
    expect(left).toEqual([]);
  });

  it("30일 정리 cron은 블로그 전용 버킷 주소를 찾는다", () => {
    const src = readFileSync("src/app/api/automation/blog/cron/cleanup-images/route.ts", "utf8");
    expect(src).toContain("public\\/blog-post-images\\/");
    expect(src).not.toMatch(/public\\\/post-images\\\//);
  });
});
