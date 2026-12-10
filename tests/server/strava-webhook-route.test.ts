/**
 * Strava 웹훅 경로(route.ts) 시험. 서비스는 대역으로 바꾸고, 경로가 직접 하는 일만 본다.
 * - 본문 크기: content-length 머리글과 실제 읽은 바이트 둘 다로 자름(4096바이트까지 통과)
 * - 응답 뒤(after) 작업: 대기열이면 처리, 철회 확인이 필요하면 확인, 그 밖에는 예약 0
 * - 서비스가 던지면 500 retry(Strava가 다시 보냄)
 * 실제 Strava 자료는 쓰지 않는다(가짜 이벤트만).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  after: [] as (() => unknown)[],
  posts: [] as string[],
  reply: { status: 200, body: { ok: true } as unknown, queued: false, verifyDeauth: undefined as string | undefined },
  throwOnPost: false,
  throwAfter: false,
  processed: 0,
  verified: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (fn: () => unknown) => {
    state.after.push(fn);
  },
}));
vi.mock("@/server/strava/service", () => ({
  stravaWebhookGet: (q: URLSearchParams) => ({ status: 200, body: { "hub.challenge": q.get("hub.challenge") } }),
  stravaWebhookPost: async (raw: string) => {
    state.posts.push(raw);
    if (state.throwOnPost) throw new Error("db down");
    return state.reply;
  },
  processStravaEvents: async () => {
    state.processed += 1;
    if (state.throwAfter) throw new Error("queue down");
  },
  verifyStravaDeauth: async (athlete: string) => {
    state.verified.push(athlete);
    if (state.throwAfter) throw new Error("strava down");
    return "deauthorized";
  },
}));

let route: typeof import("@/app/api/strava/webhook/route");
let MAX: number;
beforeAll(async () => {
  route = await import("@/app/api/strava/webhook/route");
  MAX = (await import("@/server/strava/core")).WEBHOOK_MAX_BYTES;
}, 60_000);

beforeEach(() => {
  state.after = [];
  state.posts = [];
  state.reply = { status: 200, body: { ok: true }, queued: false, verifyDeauth: undefined };
  state.throwOnPost = false;
  state.throwAfter = false;
  state.processed = 0;
  state.verified = [];
});

const URL_ = "https://example.test/api/strava/webhook";
/** 머리글 없이 조각으로 흘려 보내는 본문(content-length를 믿지 않는지 보려고). */
function streamed(chunks: Uint8Array[], headers: Record<string, string> = {}) {
  let i = 0;
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < chunks.length) {
        pulled += 1;
        c.enqueue(chunks[i++]!);
      } else c.close();
    },
    cancel() {
      cancelled = true;
    },
  }, { highWaterMark: 0 }); // 미리 당겨 오지 않음: pulled는 경로가 실제로 읽은 조각 수
  const req = new Request(URL_, { method: "POST", body, headers, duplex: "half" } as RequestInit);
  return { req, stats: () => ({ pulled, cancelled }) };
}
const bytes = (n: number, ch = "a") => new TextEncoder().encode(ch.repeat(n));

describe("웹훅 경로: 본문 크기", () => {
  it("content-length가 한도를 넘으면 본문을 읽지 않고 413, 서비스 호출 0", async () => {
    const { req, stats } = streamed([bytes(10)], { "content-length": String(MAX + 1) });
    const res = await route.POST(req);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "too_large" });
    expect(state.posts).toEqual([]);
    expect(stats().pulled).toBe(0);
  });

  it("머리글이 없거나 작게 속여도 실제 읽은 바이트가 한도를 넘으면 그 자리에서 멈추고 413", async () => {
    const chunks = Array.from({ length: 50 }, () => bytes(1024));
    for (const headers of [{}, { "content-length": "10" }] as Record<string, string>[]) {
      const { req, stats } = streamed(chunks, headers);
      const res = await route.POST(req);
      expect(res.status, JSON.stringify(headers)).toBe(413);
      expect(state.posts).toEqual([]);
      // 4KB+1을 넘긴 조각에서 멈춤: 50조각을 끝까지 읽지 않고 취소
      expect(stats().pulled).toBeLessThanOrEqual(6);
      expect(stats().cancelled).toBe(true);
    }
  });

  it("딱 한도(4096바이트)는 통과, 한글은 글자 수가 아니라 바이트로 셈", async () => {
    const ok = streamed([bytes(MAX - 1000), bytes(1000)]);
    expect((await route.POST(ok.req)).status).toBe(200);
    expect(Buffer.byteLength(state.posts[0]!, "utf8")).toBe(MAX);
    // 한글 한 글자 3바이트: 1366자 = 4098바이트 → 413(글자 수로는 한도 안)
    const ko = streamed([new TextEncoder().encode("가".repeat(1366))]);
    expect((await route.POST(ko.req)).status).toBe(413);
    expect(state.posts).toHaveLength(1);
  });

  it("조각 경계에서 잘린 한글도 합친 뒤 그대로 넘김, 빈 본문은 빈 글로 넘김", async () => {
    const enc = new TextEncoder().encode('{"t":"가나"}');
    const { req } = streamed([enc.slice(0, 7), enc.slice(7)]);
    await route.POST(req);
    expect(state.posts[0]).toBe('{"t":"가나"}');
    await route.POST(new Request(URL_, { method: "POST" }));
    expect(state.posts[1]).toBe("");
  });
});

describe("웹훅 경로: 응답과 응답 뒤 작업", () => {
  it("서비스 답의 상태·본문을 그대로, 대기열이 없으면 응답 뒤 작업 예약 0", async () => {
    state.reply = { status: 200, body: { result: "ignored" }, queued: false, verifyDeauth: undefined };
    const res = await route.POST(streamed([bytes(20)]).req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "ignored" });
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(state.after).toHaveLength(0);
  });

  it("대기열에 넣었으면 응답 뒤 처리 한 번, 처리 실패는 삼킴(응답에 영향 없음)", async () => {
    state.reply = { status: 200, body: { result: "queued" }, queued: true, verifyDeauth: undefined };
    const res = await route.POST(streamed([bytes(20)]).req);
    expect(res.status).toBe(200);
    expect(state.processed).toBe(0); // 응답 전에는 안 함
    expect(state.after).toHaveLength(1);
    await state.after[0]!();
    expect(state.processed).toBe(1);
    expect(state.verified).toEqual([]);
  });

  it("철회 확인이 필요하면 응답 뒤 그 선수 번호로 확인 한 번, 응답에는 선수 번호를 싣지 않음", async () => {
    state.reply = { status: 200, body: { result: "verify_deauth" }, queued: false, verifyDeauth: "12345" };
    const res = await route.POST(streamed([bytes(20)]).req);
    const text = await res.text();
    expect(text).not.toContain("12345");
    expect(state.after).toHaveLength(1);
    await state.after[0]!();
    expect(state.verified).toEqual(["12345"]);
    expect(state.processed).toBe(0);
  });

  it("응답 뒤 처리·철회 확인이 던져도 삼킴(응답 뒤 작업이 거부되지 않음): 지우면 빨간불", async () => {
    state.throwAfter = true;
    state.reply = { status: 200, body: { result: "queued" }, queued: true, verifyDeauth: undefined };
    expect((await route.POST(streamed([bytes(20)]).req)).status).toBe(200);
    await expect(Promise.resolve(state.after[0]!())).resolves.toBeUndefined();
    expect(state.processed).toBe(1);
    state.reply = { status: 200, body: { result: "verify_deauth" }, queued: false, verifyDeauth: "12345" };
    expect((await route.POST(streamed([bytes(20)]).req)).status).toBe(200);
    await expect(Promise.resolve(state.after[1]!())).resolves.toBeUndefined();
    expect(state.verified).toEqual(["12345"]);
  });

  it("서비스가 던지면 500 retry, 응답 뒤 작업 예약 0", async () => {
    state.throwOnPost = true;
    const res = await route.POST(streamed([bytes(20)]).req);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "retry" });
    expect(state.after).toHaveLength(0);
  });

  it("GET(구독 확인)은 서비스 답을 그대로", async () => {
    const res = await route.GET(new Request(`${URL_}?hub.challenge=abc&hub.mode=subscribe`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ "hub.challenge": "abc" });
  });
});
