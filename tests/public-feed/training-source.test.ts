/**
 * HOME-08 B2 r2 공개 읽기(training-source) — 계약 r2 공개 7개 필드만, 실패는 null.
 * 실제 DB·네트워크 없음. B1 r2 후보 위 PGlite에서 뽑은 실제 응답(fixtures/b1-pglite-responses.json, 합성 값)을 함께 쓴다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { trainingCard } from "@/lib/content/training-public";
import { loadTrainingPublicSource, parseTrainingPublicSource, TRAINING_PUBLIC_RPC } from "@/server/public-feed/training-source-core";
import { readFileSync } from "node:fs";

const fixture = JSON.parse(readFileSync(new URL("../training-server/fixtures/b1-pglite-responses.json", import.meta.url), "utf8")) as {
  publicEmpty: unknown;
  publicApproved: { updatedOn: string; stale: boolean } & Record<string, unknown>;
};

const VALID = {
  approvedAt: "2027-01-15",
  trainingStartDate: "2026-12-01",
  totalMeters: 1_234_567,
  today: { date: "2027-01-15", kind: "distance", meters: 38_500 },
  updatedOn: "2027-01-15",
  stale: false,
  source: "admin_manual",
};
const KEYS = ["approvedAt", "source", "stale", "today", "totalMeters", "trainingStartDate", "updatedOn"];

describe("parseTrainingPublicSource", () => {
  it("정상 값은 7개 필드만 새 객체로, 다른 키는 버린다", () => {
    const out = parseTrainingPublicSource({ ...VALID, approvedBy: "x", entries: [1], today: { ...VALID.today, note: "y" } });
    expect(out).toEqual(VALID);
    expect(Object.keys(out ?? {}).sort()).toEqual(KEYS);
    expect(Object.keys(out?.today ?? {}).sort()).toEqual(["date", "kind", "meters"]);
  });

  it("r1의 정확한 시각 updatedAt이 섞여 와도 내보내지 않는다", () => {
    const out = parseTrainingPublicSource({ ...VALID, updatedAt: "2027-01-15T10:00:00.000Z" });
    expect(out).toEqual(VALID);
    expect(JSON.stringify(out)).not.toContain("T10:00");
  });

  it("쉬는 날, 오늘 없음(null), 시작일 TBD, 늦음(stale 참)도 받는다", () => {
    expect(parseTrainingPublicSource({ ...VALID, today: { date: "2027-01-15", kind: "rest", meters: 5 } })?.today).toEqual({ date: "2027-01-15", kind: "rest" });
    expect(parseTrainingPublicSource({ ...VALID, today: null })?.today).toBeNull();
    expect(parseTrainingPublicSource({ ...VALID, trainingStartDate: "TBD" })?.trainingStartDate).toBe("TBD");
    expect(parseTrainingPublicSource({ ...VALID, stale: true })?.stale).toBe(true);
  });

  it.each([
    ["예전 source self_record", { ...VALID, source: "self_record" }],
    ["아직 없는 source strava", { ...VALID, source: "strava" }],
    ["approvedAt 없음", { ...VALID, approvedAt: undefined }],
    ["approvedAt 시각 포함", { ...VALID, approvedAt: "2027-01-15T00:00:00Z" }],
    ["approvedAt 없는 날짜", { ...VALID, approvedAt: "2027-02-30" }],
    ["시작일 형식", { ...VALID, trainingStartDate: "2026-1-1" }],
    ["시작일 없는 날짜", { ...VALID, trainingStartDate: "2026-13-01" }],
    ["음수 거리", { ...VALID, totalMeters: -1 }],
    ["소수 거리", { ...VALID, totalMeters: 1.5 }],
    ["문자 거리", { ...VALID, totalMeters: "100" }],
    ["r1 모양(updatedOn·stale 없이 updatedAt만)", { ...VALID, updatedOn: undefined, stale: undefined, updatedAt: "2027-01-15T10:00:00.000Z" }],
    ["updatedOn 없음", { ...VALID, updatedOn: undefined }],
    ["updatedOn 시각 포함", { ...VALID, updatedOn: "2027-01-15T10:00:00.000Z" }],
    ["updatedOn 없는 날짜", { ...VALID, updatedOn: "2027-02-29" }],
    ["stale 없음", { ...VALID, stale: undefined }],
    ["stale 글자", { ...VALID, stale: "false" }],
    ["stale 숫자", { ...VALID, stale: 0 }],
    ["stale null", { ...VALID, stale: null }],
    ["today 모르는 kind", { ...VALID, today: { date: "2027-01-15", kind: "walk" } }],
    ["today 거리 없음", { ...VALID, today: { date: "2027-01-15", kind: "distance" } }],
    ["today 날짜 형식", { ...VALID, today: { date: "20270115", kind: "rest" } }],
    ["today 없음(undefined)", { ...VALID, today: undefined }],
    ["배열", [VALID]],
    ["null", null],
    ["문자열", "x"],
  ])("형식 오류는 null: %s", (_label, raw) => {
    expect(parseTrainingPublicSource(raw)).toBeNull();
  });
});

describe("loadTrainingPublicSource", () => {
  const calls: Array<[string, unknown]> = [];
  beforeEach(() => {
    calls.length = 0;
  });
  const client = (result: () => Promise<{ data: unknown; error: unknown }>) => ({
    rpc: (fn: string, params?: unknown) => {
      calls.push([fn, params]);
      return result();
    },
  });

  it("공개 함수만 인수 없이 한 번 부른다", async () => {
    const out = await loadTrainingPublicSource(() => client(async () => ({ data: VALID, error: null })));
    expect(out).toEqual(VALID);
    expect(calls).toEqual([[TRAINING_PUBLIC_RPC, undefined]]);
    expect(TRAINING_PUBLIC_RPC).toBe("training_public_snapshot");
  });

  it("연결 설정 없음, DB 오류, 거절된 약속, 동기 예외, 승인본 없음(null)은 모두 null", async () => {
    expect(await loadTrainingPublicSource(() => null)).toBeNull();
    expect(await loadTrainingPublicSource(() => client(async () => ({ data: VALID, error: { code: "42501", message: "permission denied" } })))).toBeNull();
    expect(await loadTrainingPublicSource(() => client(() => Promise.reject(new Error("network"))))).toBeNull();
    expect(await loadTrainingPublicSource(() => { throw new Error("config"); })).toBeNull();
    expect(await loadTrainingPublicSource(() => client(async () => ({ data: null, error: null })))).toBeNull();
  });

  it("B1 r2 PGlite 실제 응답: 7개 필드 그대로 통과하고 trainingCard가 카드를 만든다, 승인 전은 null", async () => {
    expect(await loadTrainingPublicSource(() => client(async () => ({ data: fixture.publicEmpty, error: null })))).toBeNull();
    expect(Object.keys(fixture.publicApproved).sort()).toEqual(KEYS);
    expect(fixture.publicApproved.stale).toBe(false);
    const src = await loadTrainingPublicSource(() => client(async () => ({ data: fixture.publicApproved, error: null })));
    expect(src).toEqual(fixture.publicApproved);
    // 마지막 입력 날짜 낮 12시(KST)에 본다
    const card = trainingCard(src, new Date(`${fixture.publicApproved.updatedOn}T03:00:00Z`));
    expect(card?.sourceLabel).toBe("관리자 입력 기록 기준");
    expect(card?.totalLabel).toBeTruthy();
    expect(card?.stale).toBe(false);
  });
});

describe("training-source.ts 진입점", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it("공개 키 client(세션 없음)로 읽고 secret 키는 쓰지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test_only");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test_only");
    const created: Array<{ url: string; key: string; opts: unknown }> = [];
    vi.doMock("server-only", () => ({}));
    vi.doMock("@supabase/supabase-js", () => ({
      createClient: (url: string, key: string, opts: unknown) => {
        created.push({ url, key, opts });
        return { rpc: async () => ({ data: VALID, error: null }) };
      },
    }));
    const { getTrainingPublicSource } = await import("@/server/public-feed/training-source");
    expect(await getTrainingPublicSource()).toEqual(VALID);
    expect(created).toHaveLength(1);
    expect(created[0]?.key).toBe("sb_publishable_test_only");
    expect(created[0]?.opts).toMatchObject({ auth: { persistSession: false, autoRefreshToken: false } });
  });

  it("공개 설정이 없으면 client를 만들지 않고 null", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    const created: unknown[] = [];
    vi.doMock("server-only", () => ({}));
    vi.doMock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => (created.push(a), {}) }));
    const { getTrainingPublicSource } = await import("@/server/public-feed/training-source");
    expect(await getTrainingPublicSource()).toBeNull();
    expect(created).toEqual([]);
  });
});
