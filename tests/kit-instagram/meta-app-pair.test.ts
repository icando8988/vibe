import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

/**
 * Meta 앱 키 "같은 칸 쌍"(Claude-IT12master msg_abe1938ad543, CC-BACKEND-01 2026-12-05).
 * 예전: facebook_app_id만 있고 시크릿이 없어도 그 칸을 골라, 단추는 보이는데 콜백에서 실패. 이제 ID·시크릿 둘 다 있는 쌍만.
 */
vi.mock("server-only", () => ({}));
const stored: Record<string, string | null> = {};
vi.mock("@/server/kit-instagram/lib/operatorKeys", () => ({
  readKitKey: async (p: string) => stored[p] ?? null,
  registeredKitKeys: async () => new Set(Object.keys(stored).filter((k) => stored[k])),
}));

const NAMES = ["facebook_app_id", "facebook_app_secret", "meta_app_id", "meta_app_secret"] as const;

describe("판정 함수 metaAppPairSource — 16가지 전부", () => {
  for (let mask = 0; mask < 16; mask++) {
    const have = new Set(NAMES.filter((_, i) => mask & (1 << i)));
    const want = have.has("facebook_app_id") && have.has("facebook_app_secret") ? "facebook" : have.has("meta_app_id") && have.has("meta_app_secret") ? "meta" : null;
    it(`${[...have].join("+") || "없음"} → ${want}`, async () => {
      const { metaAppPairSource } = await import("@/server/kit-instagram/lib/metaAppPair");
      expect(metaAppPairSource((p) => have.has(p))).toBe(want);
    });
  }
  it("Facebook ID만 있고 시크릿 없음 + meta 쌍 → meta(예전 결함 경우)", async () => {
    const { metaAppPairSource } = await import("@/server/kit-instagram/lib/metaAppPair");
    expect(metaAppPairSource((p) => p !== "facebook_app_secret")).toBe("meta");
  });
});

describe("서버 함수 resolveMetaAppPair(실제 코드, 키 저장소만 가짜)", () => {
  const set = (v: Partial<Record<(typeof NAMES)[number], string>>) => {
    for (const n of NAMES) stored[n] = v[n] ?? null;
  };
  it("같은 칸의 ID·시크릿을 함께 돌려준다", async () => {
    const { resolveMetaAppPair } = await import("@/server/kit-instagram/lib/apiKeys");
    set({ facebook_app_id: "111111", facebook_app_secret: "F".repeat(32), meta_app_id: "222222", meta_app_secret: "M".repeat(32) });
    expect(await resolveMetaAppPair({} as never, "u")).toEqual({ appId: "111111", appSecret: "F".repeat(32), source: "facebook" });
    set({ facebook_app_id: "111111", meta_app_id: "222222", meta_app_secret: "M".repeat(32) });
    expect(await resolveMetaAppPair({} as never, "u")).toEqual({ appId: "222222", appSecret: "M".repeat(32), source: "meta" });
    set({ facebook_app_id: "111111", meta_app_secret: "M".repeat(32) });
    expect(await resolveMetaAppPair({} as never, "u")).toBeNull();
    set({});
    expect(await resolveMetaAppPair({} as never, "u")).toBeNull();
  });
});

describe("네 곳이 같은 함수를 쓴다(옛 고르기 남지 않음)", () => {
  const files = [
    "src/server/kit-instagram/lib/actions/accounts.ts",
    "src/app/api/automation/instagram/instagram/callback/route.ts",
    "src/app/api/automation/instagram/instagram/callback/unified/route.ts",
  ];
  it.each(files)("%s", (f) => {
    const src = readFileSync(f, "utf8");
    expect(src).toContain("resolveMetaAppPair(supabase, user.id)");
    expect(src).not.toMatch(/fbId \?/);
    expect(src).not.toContain('resolveApiKey(supabase, user.id, "facebook_app_id")');
  });
  it("연결 시작·확정 저장 둘 다 쌍 함수", () => {
    const src = readFileSync(files[0]!, "utf8");
    expect(src.match(/resolveMetaAppPair\(supabase, user\.id\)/g)).toHaveLength(2);
  });
  it("Instagram 로그인(BYOK) 콜백은 그대로 meta 칸", () => {
    const src = readFileSync("src/app/api/automation/instagram/instagram/callback/byok/route.ts", "utf8");
    expect(src).toContain('resolveApiKey(supabase, user.id, "meta_app_secret")');
  });
});
