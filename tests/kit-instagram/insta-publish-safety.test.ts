/**
 * 인스타 게시 안전 장치(BE-INSTA-PUBLISH-SAFETY R2, Claude-master msg_de66f7ff0b21).
 * 1. 앞 단계 시간 제한(컨테이너 30초·상태 묻기 15초·글 주소 15초), 마지막 게시 120초·재시도 0.
 * 2. 마지막 게시 결과를 모르면(끊김·시간 초과·5xx·Meta Timeout·일시 오류·2xx인데 id 없음) InstagramPublishOutcomeUnknownError.
 * 3. 게시 핵심: 결과 모름 → publish_unknown(DB에 값이 아직 없으면 확인 안내 붙인 failed). 조건부 잡기.
 * 4. 즉시 게시 동작은 insta-publish-safety-actions.test.ts(게시 핵심을 흉내 내야 해서 따로).
 * 5. 멈춤 판정 360초, 카드뉴스는 결과 모름을 일시 오류로(확인 안내·이미 올라갔는지 확인).
 * Meta 실호출 없음(가짜 fetch), DB는 흉내.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/kit-instagram/lib/instagram/publishSwitch", () => ({ assertInstagramPublishOpen: async () => undefined }));

const base = { actorId: "u1", graphBase: "https://graph.facebook.com/v21.0", accessToken: "T", igUserId: "1784", caption: "c" };
type R = Response | "network" | "timeout";
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const res = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

function mockFetch(byStep: { container?: () => R; status?: () => R; publish?: () => R; permalink?: () => R }) {
  const calls: Array<{ url: string; signal: boolean }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ url, signal: (init as RequestInit | undefined)?.signal instanceof AbortSignal });
    const pick = url.includes("/media_publish") ? byStep.publish ?? (() => ok({ id: "M1" }))
      : url.endsWith("/media") ? byStep.container ?? (() => ok({ id: "C1" }))
      : url.includes("fields=status_code") ? byStep.status ?? (() => ok({ status_code: "FINISHED" }))
      : url.includes("fields=permalink") ? byStep.permalink ?? (() => ok({ permalink: "https://www.instagram.com/p/x/" }))
      : () => { throw new Error(`예상 밖 호출 ${url}`); };
    const r = pick();
    if (r === "network") throw new TypeError("fetch failed");
    if (r === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return r;
  });
  return calls;
}
const publishes = (calls: Array<{ url: string }>) => calls.filter((c) => c.url.includes("/media_publish")).length;
const pub = () => import("@/server/kit-instagram/lib/instagram/publish");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("1·2. 게시 함수(publish.ts)", () => {
  it.each([
    ["끊김", () => "network" as R],
    ["시간 초과", () => "timeout" as R],
    ["503", () => res(503, { error: { message: "Service Unavailable" } })],
    ["Meta 자체 Timeout(400)", () => res(400, { error: { message: "Timeout", code: 2 } })],
    ["Meta 일시 오류 표시", () => res(400, { error: { message: "Please retry", code: 2, is_transient: true } })],
    ["400 본문 깨짐", () => res(400, "<html>")],
    ["2xx 본문 깨짐", () => res(200, "<html>")],
    ["2xx id 없음", () => ok({})],
  ])("마지막 게시 %s → 결과 모름, 한 번만 보냄, 주소 조회 안 함", async (_n, publish) => {
    const calls = mockFetch({ publish });
    const { publishInstagramPost, isInstagramPublishOutcomeUnknown, INSTAGRAM_PUBLISH_UNKNOWN_MESSAGE } = await pub();
    const err = await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" }).catch((e) => e);
    expect(isInstagramPublishOutcomeUnknown(err)).toBe(true);
    expect(err.message).toBe(INSTAGRAM_PUBLISH_UNKNOWN_MESSAGE);
    expect(publishes(calls)).toBe(1);
    expect(calls.some((c) => c.url.includes("fields=permalink"))).toBe(false);
  });

  it("마지막 게시 일반 오류(400, Timeout 아님) → 보통 오류(결과 모름 아님), 연결 끊김(190) → 다시 연결 안내", async () => {
    const { publishInstagramPost, isInstagramPublishOutcomeUnknown, InstagramConnectionLostError } = await pub();
    mockFetch({ publish: () => res(400, { error: { message: "Media ID is not available", code: 9007 } }) });
    const e1 = await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" }).catch((e) => e);
    expect(isInstagramPublishOutcomeUnknown(e1)).toBe(false);
    expect(e1.message).toBe("Media ID is not available");
    vi.restoreAllMocks();
    mockFetch({ publish: () => res(400, { error: { message: "x", code: 190 } }) });
    expect(await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" }).catch((e) => e)).toBeInstanceOf(InstagramConnectionLostError);
  });

  it("컨테이너 만들기 시간 초과 → 게시 전이라 짧게 재시도(최대 3번) 뒤 오류, 마지막 게시 안 보냄", async () => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as never);
    const calls = mockFetch({ container: () => "timeout" });
    const { publishInstagramPost, isInstagramPublishOutcomeUnknown } = await pub();
    const err = await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" }).catch((e) => e);
    expect(isInstagramPublishOutcomeUnknown(err)).toBe(false);
    expect(calls.filter((c) => c.url.endsWith("/media"))).toHaveLength(3);
    expect(publishes(calls)).toBe(0);
  });

  it("상태 묻기가 한 번 끊겨도 마감 안에서 다시 묻고 게시", async () => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as never);
    let n = 0;
    const calls = mockFetch({ status: () => (n++ === 0 ? "timeout" : ok({ status_code: "FINISHED" })) });
    const { publishInstagramPost } = await pub();
    expect(await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" })).toEqual({ mediaId: "M1", permalink: "https://www.instagram.com/p/x/" });
    expect(calls.filter((c) => c.url.includes("fields=status_code"))).toHaveLength(2);
    expect(publishes(calls)).toBe(1);
  });

  it("글 주소 시간 초과 → 게시 성공, 주소 빈 값", async () => {
    mockFetch({ permalink: () => "timeout" });
    const { publishInstagramPost } = await pub();
    expect(await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" })).toEqual({ mediaId: "M1", permalink: "" });
  });

  it("모든 단계에 시간 제한(signal), 값은 30·15·120·15초", async () => {
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => { timeouts.push(ms); return real(ms); });
    const calls = mockFetch({});
    const { publishInstagramPost } = await pub();
    await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" });
    expect(calls.map((c) => c.signal)).toEqual([true, true, true, true]);
    expect(timeouts).toEqual([30_000, 15_000, 120_000, 15_000]);
  });

  it("카드뉴스 여러 장도 마지막 게시 끊김 → 결과 모름, 한 번만", async () => {
    const calls = mockFetch({ publish: () => "network" });
    const { publishInstagramCarousel, isInstagramPublishOutcomeUnknown } = await pub();
    expect(isInstagramPublishOutcomeUnknown(await publishInstagramCarousel({ ...base, imageUrls: ["https://x/1.jpg", "https://x/2.jpg"] }).catch((e) => e))).toBe(true);
    expect(publishes(calls)).toBe(1);
  });
});

// ── 3. 게시 핵심(publish-core): 흉내 DB ──
type Op = { table: string; ops: Array<[string, unknown[]]> };
function fakeSupabase(opts: { unknownUpdateError?: boolean; claimRow?: boolean } = {}) {
  const log: Op[] = [];
  const client = {
    from(table: string) {
      const op: Op = { table, ops: [] };
      log.push(op);
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "update", "eq", "in", "order", "maybeSingle"]) {
        chain[m] = (...args: unknown[]) => { op.ops.push([m, args]); return chain; };
      }
      chain.then = (resolve: (v: unknown) => void) => {
        if (table === "insta_post_slides") return resolve({ data: [{ image_url: "https://x/a.jpg" }], error: null });
        const upd = op.ops.find(([m]) => m === "update")?.[1][0] as { status?: string } | undefined;
        if (upd?.status === "publish_unknown" && opts.unknownUpdateError) return resolve({ data: null, error: { message: "violates check constraint" } });
        if (op.ops.some(([m]) => m === "maybeSingle")) return resolve({ data: opts.claimRow === false ? null : { id: "p1" }, error: null });
        resolve({ data: null, error: null });
      };
      return chain;
    },
  };
  const updates = () => log.filter((o) => o.table === "insta_posts").map((o) => o.ops.find(([m]) => m === "update")?.[1][0]).filter(Boolean);
  return { client, log, updates };
}

describe("3. 게시 핵심(publish-core)", () => {
  const params = (supabase: unknown) => ({ supabase: supabase as never, postId: "p1", userId: "u1", caption: "c", hashtags: [], igUserId: "1784", accessToken: "T", authMethod: "facebook_login" as const });

  it("결과 모름 → publish_unknown으로 기록(outcomeUnknown), 다시 보내지 않음", async () => {
    const calls = mockFetch({ publish: () => "timeout" });
    const db = fakeSupabase();
    const { publishPost } = await import("@/server/kit-instagram/lib/posts/publish-core");
    const out = await publishPost(params(db.client));
    expect(out).toMatchObject({ success: false, outcomeUnknown: true });
    expect(db.updates().map((u) => (u as { status: string }).status)).toEqual(["publishing", "publish_unknown"]);
    expect(publishes(calls)).toBe(1);
  });

  it("DB에 publish_unknown 값이 아직 없으면(마이그레이션 전) 확인 안내를 붙인 failed로", async () => {
    mockFetch({ publish: () => "network" });
    const db = fakeSupabase({ unknownUpdateError: true });
    const { publishPost, INSTAGRAM_CHECK_FIRST_PREFIX } = await import("@/server/kit-instagram/lib/posts/publish-core");
    await publishPost(params(db.client));
    const u = db.updates() as Array<{ status: string; error_message?: string }>;
    expect(u.map((x) => x.status)).toEqual(["publishing", "publish_unknown", "failed"]);
    expect(u[2]!.error_message!.startsWith(INSTAGRAM_CHECK_FIRST_PREFIX)).toBe(true);
  });

  it("일반 오류는 예전처럼 failed(결과 모름 아님)", async () => {
    mockFetch({ publish: () => res(400, { error: { message: "Media ID is not available", code: 9007 } }) });
    const db = fakeSupabase();
    const { publishPost } = await import("@/server/kit-instagram/lib/posts/publish-core");
    expect(await publishPost(params(db.client))).toEqual({ success: false, errorMessage: "Media ID is not available" });
    expect(db.updates().map((u) => (u as { status: string }).status)).toEqual(["publishing", "failed"]);
  });

  it("조건부 잡기: 못 잡으면 Meta에 아무것도 보내지 않음, 잡으면 상태·시각 조건을 건다", async () => {
    const calls = mockFetch({});
    const { publishPost } = await import("@/server/kit-instagram/lib/posts/publish-core");
    const miss = fakeSupabase({ claimRow: false });
    expect(await publishPost({ ...params(miss.client), claimFrom: { statuses: ["publish_unknown"] } })).toMatchObject({ success: false });
    expect(calls).toHaveLength(0);
    const hit = fakeSupabase();
    expect(await publishPost({ ...params(hit.client), claimFrom: { statuses: ["publishing"], updatedAt: "2026-12-09T00:00:00Z" } })).toEqual({ success: true });
    expect(hit.log[0]!.ops).toEqual(expect.arrayContaining([["in", ["status", ["publishing"]]], ["eq", ["updated_at", "2026-12-09T00:00:00Z"]]]));
    expect(publishes(calls)).toBe(1);
  });
});

describe("5. 멈춤 판정·카드뉴스", () => {
  it("멈춤 판정은 360초(예약 실행 한도 300초보다 김)", async () => {
    const { PUBLISH_STUCK_THRESHOLD_MS, isPublishStuck } = await import("@/server/kit-instagram/lib/posts/publishStatus");
    expect(PUBLISH_STUCK_THRESHOLD_MS).toBe(360_000);
    const now = Date.now();
    expect(isPublishStuck("publishing", new Date(now - 300_000).toISOString())).toBe(false);
    expect(isPublishStuck("publishing", new Date(now - 361_000).toISOString())).toBe(true);
    expect(isPublishStuck("publish_unknown", new Date(now - 999_000).toISOString())).toBe(false);
  });

  it("카드뉴스: 결과 모름 문구(publishPaths가 감싼 모양)는 일시 오류 → 확인 안내·이미 올라갔는지 확인", async () => {
    const { isTransientPublishError } = await import("@/server/kit-instagram/lib/cardnews/schedule");
    const { INSTAGRAM_PUBLISH_UNKNOWN_MESSAGE } = await pub();
    expect(isTransientPublishError(`인스타그램 게시에 실패했습니다. ${INSTAGRAM_PUBLISH_UNKNOWN_MESSAGE}`)).toBe(true);
    expect(isTransientPublishError("인스타그램 게시에 실패했습니다. Media ID is not available")).toBe(false);
  });
});
