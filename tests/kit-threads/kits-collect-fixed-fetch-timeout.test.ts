/**
 * 글감 수집용 고정 주소 요청의 시간 제한(BE-COLLECT-FIXED-FETCH-TIMEOUT, Claude-master msg_82ea8650144f).
 * 대상: 블로그·쓰레드·인스타 collector.ts의 NewsBlur 요청 3개(로그인·구독 피드·피드 글), 블로그 Google 뉴스 RSS 2개.
 * 예전: 시간 제한 없음(상대가 멈추면 서버 함수 제한 시간까지 붙잡힘). 지금: 20초, 본문 읽기까지, 넘으면 한국어 문구.
 * 전역 fetch를 감싸 www.newsblur.com·news.google.com만 로컬 서버로 돌린다(실제 fetch·실제 신호, 네트워크 없음).
 */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/kits/threads/lib/ai/operatorJson", () => ({ generateOperatorJson: async () => ({}) }));

const h = { hits: [] as string[], mode: "ok", news: [] as string[], drips: 0 };

const RSS = (titles: string[]) =>
  `<?xml version="1.0"?><rss><channel>${titles.map((t) => `<item><title>${t} - 몽골일보</title><link>https://example.com/${encodeURIComponent(t)}</link><description>${t} 요약</description></item>`).join("")}</channel></rss>`;

function drip(res: ServerResponse, head: string) {
  res.writeHead(200, { "content-type": "application/json" });
  res.write(head);
  const t = setInterval(() => {
    h.drips += 1;
    res.write(" ");
  }, 20);
  res.on("close", () => clearInterval(t));
}

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    h.hits.push(u.pathname);
    if (u.pathname === "/api/login") {
      if (h.mode === "login-hang") return; // 답하지 않음
      if (h.mode === "login-401") return void res.writeHead(401).end();
      return void res.writeHead(200, { "set-cookie": "newsblur_sessionid=abc123; Path=/" }).end("{}");
    }
    if (u.pathname === "/reader/feeds") {
      if (h.mode === "feeds-drip") return drip(res, '{"feeds":{"1":{"id":1,');
      return void res.end(JSON.stringify({ feeds: { "7": { id: 7, feed_title: "몽골 소식", feed_link: "https://example.com/feed" } } }));
    }
    if (u.pathname === "/reader/feed/7") {
      if (h.mode === "stories-hang") return;
      return void res.end(JSON.stringify({ stories: [{ story_title: "초원 축제", story_permalink: "https://example.com/s1", story_content: "<p>나담 축제 소식</p>", story_date: "2026-12-08" }] }));
    }
    if (u.pathname === "/rss/search") {
      const m = h.news.shift() ?? "ok";
      if (m === "hang") return;
      return void res.end(RSS(m === "ok" ? ["첫째 뉴스", "둘째 뉴스", "셋째 뉴스"] : ["대체 뉴스 하나", "대체 뉴스 둘", "대체 뉴스 셋"]));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
    const s = String(input).replace("https://www.newsblur.com", `http://127.0.0.1:${port}`).replace("https://news.google.com", `http://127.0.0.1:${port}`);
    if (s === String(input)) throw new Error(`시험 밖 주소: ${s}`);
    return realFetch(s, init);
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  h.hits.length = 0;
  h.mode = "ok";
  h.news.length = 0;
  h.drips = 0;
});

type Collector = {
  COLLECT_FETCH_TIMEOUT_MS: number;
  newsblurLogin(u: string, p: string, timeoutMs?: number): Promise<string>;
  fetchNewsblurFeeds(c: string, timeoutMs?: number): Promise<{ id: string; title: string; link: string }[]>;
  fetchNewsblurStories(c: string, feedId: string, maxItems?: number, timeoutMs?: number): Promise<{ title: string; link: string; text: string }[]>;
};
const KITS: [string, () => Promise<Collector>][] = [
  ["블로그", () => import("@/app/admin/automation/blog/_utils/ai/collector") as Promise<Collector>],
  ["쓰레드", () => import("@/kits/threads/lib/ai/collector") as Promise<Collector>],
  ["인스타", () => import("@/server/kit-instagram/lib/ai/collector") as Promise<Collector>],
];

const fast = async (p: Promise<unknown>, msg: string) => {
  const t0 = Date.now();
  await expect(p).rejects.toThrow(msg);
  expect(Date.now() - t0).toBeLessThan(1500);
};

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/app/admin/automation/blog/_utils/ai/collector");
  await import("@/kits/threads/lib/ai/collector");
  await import("@/server/kit-instagram/lib/ai/collector");
  await import("@/app/admin/automation/blog/_utils/news/collector");
}, 60_000);

describe.each(KITS)("%s 키트 NewsBlur 요청", (_name, load) => {
  it("기본값 20초", async () => {
    expect((await load()).COLLECT_FETCH_TIMEOUT_MS).toBe(20_000);
  });

  it("정상: 로그인 → 구독 피드 → 피드 글, 결과 모양 그대로", async () => {
    const c = await load();
    const cookie = await c.newsblurLogin("id", "pw");
    expect(cookie).toBe("newsblur_sessionid=abc123");
    expect(await c.fetchNewsblurFeeds(cookie)).toEqual([{ id: "7", title: "몽골 소식", link: "https://example.com/feed" }]);
    expect(await c.fetchNewsblurStories(cookie, "7", 5)).toEqual([
      { title: "초원 축제", link: "https://example.com/s1", text: "나담 축제 소식", isoDate: "2026-12-08" },
    ]);
  });

  it("기존 오류 문구 그대로(로그인 401)", async () => {
    const c = await load();
    h.mode = "login-401";
    await expect(c.newsblurLogin("id", "pw")).rejects.toThrow("NewsBlur 로그인에 실패했습니다. (401) 아이디/비밀번호를 확인해주세요.");
  });

  it("로그인이 답하지 않으면 시간 제한으로 한국어 문구", async () => {
    const c = await load();
    h.mode = "login-hang";
    await fast(c.newsblurLogin("id", "pw", 200), "NewsBlur 로그인에 실패했습니다. (시간 초과)");
  });

  it("구독 피드: 머리글 뒤 본문(json)이 찔끔찔끔이면 본문 읽기 중 시간 제한, 접속도 끊음", async () => {
    const c = await load();
    h.mode = "feeds-drip";
    await fast(c.fetchNewsblurFeeds("newsblur_sessionid=abc123", 200), "NewsBlur 구독 피드 목록을 가져오지 못했습니다. (시간 초과)");
    const after = h.drips;
    await new Promise((r) => setTimeout(r, 150));
    expect(h.drips - after).toBeLessThanOrEqual(1);
  });

  it("피드 글이 답하지 않으면 시간 제한으로 한국어 문구", async () => {
    const c = await load();
    h.mode = "stories-hang";
    await fast(c.fetchNewsblurStories("newsblur_sessionid=abc123", "7", 5, 200), "NewsBlur 피드 글 목록을 가져오지 못했습니다. (시간 초과)");
  });
});

describe("블로그 Google 뉴스 RSS(collect24HourNews)", () => {
  const load = () => import("@/app/admin/automation/blog/_utils/news/collector");

  it("기본값 20초, 정상이면 결과 그대로(대체 검색 안 함)", async () => {
    const { collect24HourNews, NEWS_RSS_TIMEOUT_MS } = await load();
    expect(NEWS_RSS_TIMEOUT_MS).toBe(20_000);
    const r = await collect24HourNews("몽골");
    expect(r.articles.map((a) => [a.title, a.source])).toEqual([["첫째 뉴스", "몽골일보"], ["둘째 뉴스", "몽골일보"], ["셋째 뉴스", "몽골일보"]]);
    expect(h.hits).toEqual(["/rss/search"]);
  });

  it("첫 요청이 멈추면 시간 제한 뒤 원래 흐름대로 대체 검색으로 넘어감", async () => {
    const { collect24HourNews } = await load();
    h.news.push("hang", "fallback");
    const r = await collect24HourNews("몽골", 200);
    expect(r.articles.map((a) => a.title)).toEqual(["대체 뉴스 하나", "대체 뉴스 둘", "대체 뉴스 셋"]);
    expect(h.hits).toEqual(["/rss/search", "/rss/search"]);
  });

  it("둘 다 멈추면 두 번의 시간 제한 뒤 기사 없음으로 끝남(예전엔 끝없이 기다림)", async () => {
    const { collect24HourNews } = await load();
    h.news.push("hang", "hang");
    const t0 = Date.now();
    const r = await collect24HourNews("몽골", 200);
    expect(r.articles).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
