import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseKeyring } from "@/server/distribution/connections/crypto";
import type { RpcClient } from "@/server/distribution/write-runner";
import {
  API_KEY_PROVIDERS,
  decryptApiKey,
  deleteApiKey,
  effectiveEnv,
  encryptApiKey,
  isApiKeyProvider,
  listApiKeyStatus,
  saveApiKey,
  type ApiKeyDeps,
} from "@/server/distribution/api-keys/core";

const KEYRING_RAW = `v2:${randomBytes(32).toString("base64")}`;
const kr = parseKeyring(KEYRING_RAW);
if (kr.status !== "ok") throw new Error("키링 준비 실패");
const keyring = kr.keyring;
const ACTOR = "11111111-1111-4111-8111-111111111111";
const OPENAI = "sk-test-" + "a".repeat(30);
const APP_ID = "1234567890";

function deps(over: Partial<ApiKeyDeps> & { rpc?: ReturnType<typeof vi.fn> } = {}): ApiKeyDeps & { rpc: ReturnType<typeof vi.fn> } {
  const rpc = over.rpc ?? vi.fn().mockResolvedValue({ data: [], error: null });
  return {
    resolveActor: async () => ({ ok: true, actorId: ACTOR }),
    getClient: () => ({ rpc: rpc as unknown as RpcClient["rpc"] }),
    getKeyring: () => kr,
    env: {},
    ...over,
    rpc,
  };
}

describe("암호화", () => {
  it("되돌릴 수 있고, 다른 provider 행으로 옮기면 풀리지 않는다", () => {
    const e = encryptApiKey(keyring, "openai_api_key", OPENAI);
    expect(e.keyVersion).toBe(2);
    expect(e.ciphertext).not.toContain(OPENAI);
    expect(decryptApiKey(keyring, "openai_api_key", e)).toBe(OPENAI);
    expect(decryptApiKey(keyring, "threads_app_secret", e)).toBeNull();
    expect(decryptApiKey(keyring, "openai_api_key", { ...e, tag: Buffer.alloc(16).toString("base64") })).toBeNull();
    expect(decryptApiKey(keyring, "openai_api_key", { ...e, keyVersion: 1 })).toBeNull();
  });
});

describe("상태 목록", () => {
  it("등록, 서버 환경값, 없음을 구별하고 값과 암호문을 돌려주지 않는다", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ provider: "openai_api_key", created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T11:00:00Z", ciphertext: "섞여 온 값" }],
      error: null,
    });
    const out = await listApiKeyStatus(deps({ rpc, env: { THREADS_APP_ID: APP_ID } }));
    expect(rpc).toHaveBeenCalledWith("distribution_list_operator_api_keys", { p_actor_id: ACTOR });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.storage).toBe("ready");
    expect(out.keys.map((k) => [k.provider, k.state])).toEqual([
      ["openai_api_key", "registered"],
      ["threads_app_id", "server_env"],
      ["threads_app_secret", "missing"],
      ["gemini_api_key", "missing"],
      ["perplexity_api_key", "missing"],
      ["anthropic_api_key", "missing"],
      ["apify_api_key", "missing"],
      ["youtube_api_key", "missing"],
      ["pixabay_api_key", "missing"],
      ["pexels_api_key", "missing"],
      ["cronjob_org_api_key", "missing"],
      ["facebook_app_id", "missing"],
      ["facebook_app_secret", "missing"],
      ["instagram_unified_config_id", "missing"],
      ["strava_client_id", "missing"],
      ["strava_client_secret", "missing"],
    ]);
    const json = JSON.stringify(out);
    expect(json).not.toContain("섞여 온 값");
    expect(json).not.toContain(APP_ID);
    expect(out.keys[0]).toMatchObject({ registeredAt: "2026-12-03T10:00:00.000Z", updatedAt: "2026-12-03T11:00:00.000Z" });
  });

  it("관리자가 아니면 denied, 키링이 없으면 저장 준비 전", async () => {
    expect(await listApiKeyStatus(deps({ resolveActor: async () => ({ ok: false, reason: "not_admin" as never }) }))).toEqual({ status: "denied" });
    const out = await listApiKeyStatus(deps({ getKeyring: () => ({ status: "not_configured" }) }));
    expect(out).toMatchObject({ status: "ok", storage: "not_ready" });
  });
});

describe("저장과 삭제", () => {
  it("형식이 맞으면 암호화 봉투만 보내고 원문은 보내지 않는다", async () => {
    const d = deps({ rpc: vi.fn().mockResolvedValue({ data: [{}], error: null }) });
    expect(await saveApiKey(d, "openai_api_key", `  ${OPENAI}  `)).toBe("key_saved");
    const [fn, params] = d.rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(fn).toBe("distribution_save_operator_api_key");
    expect(JSON.stringify(params)).not.toContain(OPENAI);
    expect(params).toMatchObject({ p_actor_id: ACTOR, p_provider: "openai_api_key", p_key_version: 2, p_aad_version: 1 });
    const back = decryptApiKey(keyring, "openai_api_key", {
      keyVersion: 2, aadVersion: 1, ciphertext: params.p_ciphertext as string, nonce: params.p_nonce as string, tag: params.p_auth_tag as string,
    });
    expect(back).toBe(OPENAI);
  });

  it.each([
    ["없는 provider", "anthropic", OPENAI],
    ["짧은 키", "openai_api_key", "short"],
    ["앱 ID에 글자", "threads_app_id", "12ab567"],
    ["시크릿에 기호", "threads_app_secret", "abc-def-ghi-jkl-mno"],
    ["문자열 아님", "openai_api_key", 123],
  ])("%s는 저장하지 않는다", async (_n, p, v) => {
    const d = deps();
    expect(await saveApiKey(d, p, v)).toBe("key_invalid");
    expect(d.rpc).not.toHaveBeenCalled();
  });

  it("권한, 저장 준비, DB 오류를 안내 코드로 나눈다", async () => {
    expect(await saveApiKey(deps({ resolveActor: async () => ({ ok: false, reason: "not_admin" as never }) }), "openai_api_key", OPENAI)).toBe("key_denied");
    expect(await saveApiKey(deps({ getKeyring: () => ({ status: "invalid" }) }), "openai_api_key", OPENAI)).toBe("key_storage_not_ready");
    expect(await saveApiKey(deps({ getClient: () => null }), "openai_api_key", OPENAI)).toBe("key_storage_not_ready");
    expect(await saveApiKey(deps({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "42501" } }) }), "openai_api_key", OPENAI)).toBe("key_denied");
    expect(await saveApiKey(deps({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "23514" } }) }), "openai_api_key", OPENAI)).toBe("key_failed");
    expect(await saveApiKey(deps({ rpc: vi.fn().mockRejectedValue(new Error("x")) }), "openai_api_key", OPENAI)).toBe("key_failed");
  });

  it("삭제는 확인 값이 있어야 한다", async () => {
    const d = deps({ rpc: vi.fn().mockResolvedValue({ data: true, error: null }) });
    expect(await deleteApiKey(d, "openai_api_key", undefined)).toBe("key_invalid");
    expect(d.rpc).not.toHaveBeenCalled();
    expect(await deleteApiKey(d, "openai_api_key", "yes")).toBe("key_deleted");
    expect(d.rpc).toHaveBeenCalledWith("distribution_delete_operator_api_key", { p_actor_id: ACTOR, p_provider: "openai_api_key" });
  });
});

describe("서버 환경값 덮기", () => {
  it("등록 키가 서버 환경값보다 앞서고, 풀리지 않는 행은 건너뛴다", async () => {
    const good = encryptApiKey(keyring, "threads_app_id", "9999999");
    const moved = encryptApiKey(keyring, "openai_api_key", OPENAI);
    const row = (provider: string, e: typeof good) => ({ provider, key_version: e.keyVersion, aad_version: 1, ciphertext: e.ciphertext, nonce: e.nonce, auth_tag: e.tag });
    const rpc = vi.fn().mockResolvedValue({ data: [row("threads_app_id", good), row("threads_app_secret", moved)], error: null });
    const env = await effectiveEnv(deps({ rpc, env: { THREADS_APP_ID: APP_ID, THREADS_APP_SECRET: "fromenvsecret12345", OTHER: "x" } }));
    expect(rpc).toHaveBeenCalledWith("distribution_read_operator_api_keys", {});
    expect(env.THREADS_APP_ID).toBe("9999999");
    expect(env.THREADS_APP_SECRET).toBe("fromenvsecret12345");
    expect(env.OTHER).toBe("x");
  });

  it("키링 없음, 연결 없음, 오류면 서버 환경값 그대로(키링 없으면 DB를 읽지 않음)", async () => {
    const base = { THREADS_APP_ID: APP_ID };
    const noKey = deps({ env: base, getKeyring: () => ({ status: "not_configured" }) });
    expect(await effectiveEnv(noKey)).toBe(base);
    expect(noKey.rpc).not.toHaveBeenCalled();
    expect(await effectiveEnv(deps({ env: base, getClient: () => null }))).toBe(base);
    expect(await effectiveEnv(deps({ env: base, rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "x" } }) }))).toBe(base);
  });

  it("provider 목록은 계약서 3개 + 자동화 키트 10개 + 인스타 통합 로그인 구성 ID + Strava 앱 두 칸(Instagram 앱 ID·시크릿은 2026-12-06 삭제)", () => {
    expect([...API_KEY_PROVIDERS]).toEqual([
      "openai_api_key", "threads_app_id", "threads_app_secret",
      "gemini_api_key", "perplexity_api_key", "anthropic_api_key", "apify_api_key", "youtube_api_key", "pixabay_api_key", "pexels_api_key", "cronjob_org_api_key", "facebook_app_id", "facebook_app_secret",
      "instagram_unified_config_id",
      "strava_client_id", "strava_client_secret",
    ]);
  });

  it("코드 목록 = DB 제약 목록 − 삭제한 Instagram 앱 두 칸(마지막으로 제약을 바꾼 migration 기준, DB 변경 없음)", () => {
    const sql = readFileSync("supabase/migrations/20261209250000_strava_admin.sql", "utf8");
    const from = sql.indexOf("check (provider in");
    const inList = [...sql.slice(from, sql.indexOf("));", from)).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    // DB 제약·저장된 행은 그대로 둔다(삭제 여부는 나중에 주인님 결정) — 코드만 두 칸을 받지 않는다
    expect(inList).toContain("instagram_app_id");
    expect(inList).toContain("instagram_app_secret");
    expect(inList.filter((p) => p !== "instagram_app_id" && p !== "instagram_app_secret")).toEqual([...API_KEY_PROVIDERS]);
  });

  it("DB에 남은 옛 instagram_app 행은 목록·덮어쓰기에서 건너뛰고, 새로 저장하는 이름으로도 받지 않는다", async () => {
    const rows = [
      { provider: "instagram_app_id", created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T11:00:00Z" },
      { provider: "instagram_app_secret", created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T11:00:00Z" },
    ];
    const out = await listApiKeyStatus(deps({ rpc: vi.fn().mockResolvedValue({ data: rows, error: null }) }));
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.keys.map((k) => k.provider as string)).not.toContain("instagram_app_id");
    expect(out.keys.map((k) => k.provider as string)).not.toContain("instagram_app_secret");
    const env = await effectiveEnv(deps({ env: {}, rpc: vi.fn().mockResolvedValue({ data: rows.map((r) => ({ ...r, key_version: 2, aad_version: 1, ciphertext: "x", nonce: "x", auth_tag: "x" })), error: null }) }));
    expect(env.INSTAGRAM_APP_ID).toBeUndefined();
    expect(env.INSTAGRAM_APP_SECRET).toBeUndefined();
    expect(isApiKeyProvider("instagram_app_id")).toBe(false);
    expect(isApiKeyProvider("instagram_app_secret")).toBe(false);
  });
});
