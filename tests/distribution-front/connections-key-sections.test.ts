/**
 * 연결 화면 키 한 열 섹션(IT12master msg_1ed4abf8cad2): 섹션 구성·가리기·원문 미노출·줄 마크업.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/admin/distribution/connections/api-key-actions", () => ({ saveApiKeyAction: async () => {}, deleteApiKeyAction: async () => {} }));
const serverEffectiveEnv = vi.fn();
vi.mock("@/server/distribution/api-keys/service", () => ({ serverEffectiveEnv: () => serverEffectiveEnv() }));

const { KEY_SECTIONS, HIDDEN_KEY_PROVIDERS, SECRET_KEY_PROVIDERS, FULL_MASK, maskKeyValue } = await import("@/app/admin/distribution/connections/api-key-model");
const { keyPreviews } = await import("@/app/admin/distribution/connections/api-key-preview");
const { KeyRow } = await import("@/app/admin/distribution/connections/key-row");
import { API_KEY_PROVIDERS, API_KEY_SPECS, type ApiKeyListResult, type ApiKeyStatusDto } from "@/server/distribution/api-keys/core";

const dto = (provider: ApiKeyStatusDto["provider"], state: ApiKeyStatusDto["state"]): ApiKeyStatusDto => ({ provider, label: API_KEY_SPECS[provider].label, usedBy: [...API_KEY_SPECS[provider].usedBy], state, registeredAt: null, updatedAt: null });
const ok = (keys: ApiKeyStatusDto[], storage: "ready" | "not_ready" = "ready"): ApiKeyListResult => ({ status: "ok", storage, keys } as ApiKeyListResult);

beforeEach(() => serverEffectiveEnv.mockReset());

describe("섹션 구성", () => {
  it("숨긴 키(Pexels)를 뺀 모든 키가 정확히 한 섹션에 한 번 들어간다(Instagram 앱 키는 12-06 삭제)", () => {
    const all = KEY_SECTIONS.flatMap((s) => s.providers);
    expect(new Set(all).size).toBe(all.length);
    // instagram_app_*는 Backend(BE-DIST-INSTA-REMOVE)가 서버 키 종류에서도 지운다 — 지우기 전·후 모두 통과하도록 비교에서 뺀다.
    const live = [...API_KEY_PROVIDERS].filter((p) => !String(p).startsWith("instagram_app_"));
    expect([...all, ...HIDDEN_KEY_PROVIDERS].sort()).toEqual(live.sort());
    expect(all.map(String).filter((p) => p.startsWith("instagram_app_"))).toEqual([]);
  });
  it("Pexels는 화면에서 뺐다(주인님 12-05) — 키 종류에는 남고 어느 섹션에도 없다", () => {
    expect(HIDDEN_KEY_PROVIDERS).toEqual(["pexels_api_key"]);
    expect(API_KEY_PROVIDERS).toContain("pexels_api_key");
    expect(KEY_SECTIONS.flatMap((s) => s.providers)).not.toContain("pexels_api_key");
    expect(KEY_SECTIONS[2]?.providers).toEqual(["apify_api_key", "youtube_api_key", "pixabay_api_key"]);
  });
  it("섹션 순서: 플랫폼 앱 키 → AI 키 → 수집·사진 키 → 예약 → Strava(관리자 훈련 화면 전용이라 맨 뒤)", () => {
    expect(KEY_SECTIONS.map((s) => s.title)).toEqual(["플랫폼 앱 키", "AI 키", "수집·사진 키", "예약", "Strava"]);
    expect(KEY_SECTIONS[4]?.providers).toEqual(["strava_client_id", "strava_client_secret"]);
    expect(KEY_SECTIONS[1]?.providers).toEqual(["openai_api_key", "gemini_api_key", "perplexity_api_key", "anthropic_api_key"]);
  });
  it("시크릿류는 앱 시크릿 셋(Strava client secret 포함)", () => {
    expect([...SECRET_KEY_PROVIDERS].sort()).toEqual(["facebook_app_secret", "strava_client_secret", "threads_app_secret"]);
  });
});

describe("가린 값", () => {
  it("12자 이상은 앞 4자만, 짧으면 전부 가림, 길이를 알리지 않음", () => {
    expect(maskKeyValue("sk-abcdefghijklmnop")).toBe("sk-a" + FULL_MASK);
    expect(maskKeyValue("12345678901")).toBe(FULL_MASK);
    expect(maskKeyValue("a".repeat(100))).toBe(maskKeyValue("a".repeat(12)));
  });
  it("등록 키는 앞 4자, 시크릿은 전부 가림, 서버 설정값과 같으면 전부 가림, 원문은 돌려주지 않음", async () => {
    const openai = "sk-proj-SECRETVALUE-1234567890";
    const appId = "123456789012345";
    serverEffectiveEnv.mockResolvedValue({ DISTRIBUTION_OPENAI_API_KEY: openai, THREADS_APP_ID: appId, THREADS_APP_SECRET: "abcdefABCDEF1234567890", DISTRIBUTION_GEMINI_API_KEY: "ENVVALUE-same-as-env-0000" });
    vi.stubEnv("DISTRIBUTION_GEMINI_API_KEY", "ENVVALUE-same-as-env-0000");
    const out = await keyPreviews(ok([dto("openai_api_key", "registered"), dto("threads_app_id", "registered"), dto("threads_app_secret", "registered"), dto("gemini_api_key", "registered"), dto("pexels_api_key", "server_env"), dto("apify_api_key", "missing")]));
    vi.unstubAllEnvs();
    expect(out.openai_api_key).toBe("sk-p" + FULL_MASK);
    expect(out.threads_app_id).toBe("1234" + FULL_MASK);
    expect(out.threads_app_secret).toBe(FULL_MASK);
    expect(out.gemini_api_key).toBe(FULL_MASK);
    expect(out.pexels_api_key).toBe(FULL_MASK);
    expect(out).not.toHaveProperty("apify_api_key");
    const json = JSON.stringify(out);
    for (const raw of [openai, appId, "abcdefABCDEF", "ENVVALUE"]) expect(json).not.toContain(raw);
  });
  it("등록 키가 시크릿뿐이면 키 저장소를 읽지 않는다, 저장소 준비 전·실패도 읽지 않는다", async () => {
    expect(await keyPreviews(ok([dto("threads_app_secret", "registered"), dto("facebook_app_secret", "registered"), dto("openai_api_key", "missing")]))).toEqual({ threads_app_secret: FULL_MASK, facebook_app_secret: FULL_MASK });
    expect(await keyPreviews(ok([dto("openai_api_key", "registered")], "not_ready"))).toEqual({ openai_api_key: FULL_MASK });
    expect(await keyPreviews({ status: "denied" } as ApiKeyListResult)).toEqual({});
    expect(serverEffectiveEnv).not.toHaveBeenCalled();
  });
});

describe("키 한 줄 마크업", () => {
  const base = { provider: "openai_api_key" as const, anchor: "key-openai-api-key", label: "OpenAI API 키", usedBy: "글 생성", deleteText: "지우면 되돌릴 수 없습니다." };
  it("등록됨: 가린 값·상태·수정·삭제, 입력칸 없음, 조각 주소 유지", () => {
    const html = renderToStaticMarkup(h(KeyRow, { item: { ...base, stateText: "등록됨", missing: false, registered: true, masked: "sk-p" + FULL_MASK, issueUrl: "https://platform.openai.com/api-keys" }, writable: true }));
    expect(html).toContain('id="key-openai-api-key"');
    expect(html).toContain("sk-p" + FULL_MASK + " · 등록됨");
    expect(html).toMatch(/>수정<span class="ds-visually-hidden"> — OpenAI API 키<\/span><\/button>/);
    expect(html).toMatch(/>삭제<span class="ds-visually-hidden"> — OpenAI API 키<\/span><\/button>/);
    expect(html).not.toContain('type="password"');
  });
  it("미등록: 입력칸(password·빈칸)+저장이 바로 보이고 수정·삭제 없음", () => {
    const html = renderToStaticMarkup(h(KeyRow, { item: { ...base, stateText: "미등록", missing: true, registered: false }, writable: true }));
    expect(html).toContain("미등록");
    const input = html.match(/<input id="[^"]+" type="password"[^>]*>/)?.[0] ?? "";
    expect(input).toContain('name="value"');
    expect(input).toContain('required=""');
    expect(input).toContain('autoComplete="off"');
    expect(input).not.toMatch(/ value=/);
    expect(html).not.toContain(">수정<");
  });
  it("서버 설정값: 수정만(삭제할 화면 등록 값 없음)", () => {
    const html = renderToStaticMarkup(h(KeyRow, { item: { ...base, stateText: "서버 설정값 사용 중", missing: false, registered: false, masked: FULL_MASK }, writable: true }));
    expect(html).toContain(">수정<");
    expect(html).not.toContain(">삭제<");
  });
  it("저장소 준비 전: 상태만, 입력·단추 없음", () => {
    const html = renderToStaticMarkup(h(KeyRow, { item: { ...base, stateText: "미등록", missing: true, registered: false }, writable: false }));
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });
});
