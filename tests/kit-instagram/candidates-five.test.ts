import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 인스타 게시글 주제 수집 3건 → 5건(주인님 직접 지시, master msg_7c9cf52b66f1, CC-BACKEND-01 2026-12-06).
 * 유료 AI·NewsBlur·외부 페이지 실호출 없음: 수집 함수는 가짜, AI 구조화는 가짜 fetch.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/server/kit-instagram/lib/access", () => ({ requireProgramAccess: async () => ({ id: "u1" }) }));
vi.mock("@/server/kit-instagram/lib/apiKeys", () => ({ resolveApiKey: async () => "fake-key" }));
vi.mock("@/server/kit-instagram/lib/newsblurStore", () => ({
  NEWSBLUR_RECONNECT_MESSAGE: "다시 연결",
  readNewsblurCredentials: async () => ({ status: "ok", username: "u", password: "p" }),
}));

const inserted: unknown[][] = [];
vi.mock("@/server/kit-instagram/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      insert: async (rows: unknown[]) => {
        inserted.push(rows);
        return { error: null };
      },
    }),
  }),
}));

const col = vi.hoisted(() => ({
  links: [] as { url: string; title: string }[],
  stories: [] as { title: string; text: string; link: string }[],
  storyLimit: [] as number[],
  fetched: [] as string[],
  structureCalls: [] as { maxItems: number; rawText: string }[],
}));
vi.mock("@/server/kit-instagram/lib/ai/collector", async (orig) => {
  const real = await orig<typeof import("@/server/kit-instagram/lib/ai/collector")>();
  return {
    ...real,
    fetchHtmlForLinks: async () => "<html></html>",
    extractArticleLinks: () => col.links,
    rewriteToScrapableListingUrl: (u: string) => u,
    fetchUrlText: async (u: string) => {
      col.fetched.push(u);
      return `본문 ${u}`;
    },
    newsblurLogin: async () => "cookie",
    fetchNewsblurStories: async (_c: string, _f: string, max: number) => {
      col.storyLimit.push(max);
      return col.stories.slice(0, max);
    },
    searchPerplexityTrending: async () => "트렌드 자료",
    structureInstaCandidates: async ({ maxItems, rawText }: { maxItems: number; rawText: string }) => {
      col.structureCalls.push({ maxItems, rawText });
      return Array.from({ length: maxItems }, (_, i) => ({ title: `t${i}`, caption: "c", hashtags: [], keywords: [] }));
    },
  };
});

const links = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://news.example/a${i}`, title: `글${i}` }));
const stories = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `s${i}`, text: "x", link: `https://f/${i}` }));
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

// 무거운 서버 모듈을 처음 불러오는 시간이 전체 시험 부하 때 첫 시험의 5초 제한을 넘곤 해서(Tester 12-07 두 번 관찰) 미리 한 번 불러 둔다.
beforeAll(async () => {
  await import("@/server/kit-instagram/lib/actions/candidates");
}, 60_000);

beforeEach(() => {
  inserted.length = 0;
  col.fetched.length = 0;
  col.storyLimit.length = 0;
  col.structureCalls.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("1. 세 방식 모두 한 번에 5건", () => {
  it("HTTP 목록 페이지(링크 12개) → 무작위 5건만 본문을 가져와 5건 저장", async () => {
    col.links = links(12);
    const { collectFromHttpAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromHttpAction({}, form({ url: "https://news.example/section" }));
    expect(r).toEqual({ success: true, count: 5 });
    expect(col.fetched).toHaveLength(5);
    expect(new Set(col.fetched).size).toBe(5);
    expect(col.structureCalls[0]!.maxItems).toBe(5);
    expect(inserted[0]).toHaveLength(5);
  });

  it("RSS(NewsBlur) → 5건을 요청하고 5건 저장", async () => {
    col.stories = stories(9);
    const { collectFromRssAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromRssAction({}, form({ feedId: "42", feedTitle: "피드" }));
    expect(col.storyLimit).toEqual([5]);
    expect(r).toEqual({ success: true, count: 5 });
    expect(inserted[0]).toHaveLength(5);
  });

  it("Perplexity → 최대 5건으로 구조화", async () => {
    const { collectFromPerplexityAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromPerplexityAction({}, form({ topic: "여행" }));
    expect(col.structureCalls[0]!.maxItems).toBe(5);
    expect(r).toEqual({ success: true, count: 5 });
  });
});

describe("2. 글이 5건보다 적으면 있는 만큼만", () => {
  it("HTTP 목록 링크 4개 → 4건", async () => {
    col.links = links(4);
    const { collectFromHttpAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromHttpAction({}, form({ url: "https://news.example/section" }));
    expect(col.fetched).toHaveLength(4);
    expect(col.structureCalls[0]!.maxItems).toBe(4);
    expect(r).toEqual({ success: true, count: 4 });
  });

  it("HTTP 목록 링크 3개(목록 판정 최소값) → 3건", async () => {
    col.links = links(3);
    const { collectFromHttpAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromHttpAction({}, form({ url: "https://news.example/section" }));
    expect(r).toEqual({ success: true, count: 3 });
  });

  it("HTTP 링크 2개 → 예전처럼 개별 글 1건", async () => {
    col.links = links(2);
    const { collectFromHttpAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromHttpAction({}, form({ url: "https://news.example/one" }));
    expect(col.structureCalls[0]!.maxItems).toBe(1);
    expect(r).toEqual({ success: true, count: 1 });
  });

  it("RSS 글 2개 → 2건", async () => {
    col.stories = stories(2);
    const { collectFromRssAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    const r = await collectFromRssAction({}, form({ feedId: "42" }));
    expect(col.structureCalls[0]!.maxItems).toBe(2);
    expect(r).toEqual({ success: true, count: 2 });
  });

  it("RSS 글 0개 → 예전 안내 그대로", async () => {
    col.stories = [];
    const { collectFromRssAction } = await import("@/server/kit-instagram/lib/actions/candidates");
    expect(await collectFromRssAction({}, form({ feedId: "42" }))).toEqual({ error: "가져올 글이 없습니다." });
  });
});

describe("3. AI 구조화 출력 상한(가짜 fetch)", () => {
  const caption = (i: number) => `🌿 후보 ${i} `.padEnd(1000, "가");
  function fakeOpenAI(count: number) {
    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      const candidates = Array.from({ length: count }, (_, i) => ({ title: `제목${i}`, caption: caption(i), hashtags: ["a"], keywords: ["b"] }));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ candidates }) } }] }), { status: 200 });
    });
    return bodies;
  }

  it("출력 토큰 상한 14000, 요청 글에 최대 5개", async () => {
    const bodies = fakeOpenAI(5);
    const { structureInstaCandidates } = await vi.importActual<typeof import("@/server/kit-instagram/lib/ai/collector")>(
      "@/server/kit-instagram/lib/ai/collector",
    );
    const out = await structureInstaCandidates({ rawText: "자료", maxItems: 5, apiKey: "fake-key" });
    expect(out).toHaveLength(5);
    expect(bodies).toHaveLength(1); // 900자 이상이라 이어쓰기 호출 없음
    expect(bodies[0]!.max_tokens).toBe(14000);
    expect(JSON.stringify(bodies[0]!.messages)).toContain("최대 5개");
  });

  it("모델이 7개를 내도 5개까지만", async () => {
    fakeOpenAI(7);
    const { structureInstaCandidates } = await vi.importActual<typeof import("@/server/kit-instagram/lib/ai/collector")>(
      "@/server/kit-instagram/lib/ai/collector",
    );
    expect(await structureInstaCandidates({ rawText: "자료", maxItems: 5, apiKey: "fake-key" })).toHaveLength(5);
  });

  it("예산 계산: 5건 × 후보당 최대 약 2,400토큰 ≤ 14000 < gpt-4o-mini 출력 한도 16384", () => {
    expect(5 * 2400).toBeLessThanOrEqual(14000);
    expect(14000).toBeLessThan(16384);
  });
});

describe("4. 소스 고정", () => {
  const actions = readFileSync("src/server/kit-instagram/lib/actions/candidates.ts", "utf8");
  it("숫자 3으로 건수를 정하는 곳이 남지 않음", () => {
    expect(actions).toContain("const COLLECT_COUNT = 5;");
    expect(actions).not.toMatch(/fetchNewsblurStories\([^)]*,\s*3\)/);
    expect(actions).not.toMatch(/maxItems:\s*3\b/);
    expect(actions).not.toContain("CATEGORY_PAGE_PICK_COUNT");
  });
  it("후보 화면 함수 시간 300초", () => {
    const page = readFileSync("src/app/admin/automation/instagram/candidates/page.tsx", "utf8");
    expect(page).toMatch(/export const maxDuration = 300;/);
  });
  it("화면 안내문은 이미 최대 5건", () => {
    const ui = readFileSync("src/components/kit-instagram/candidates/CandidateCollector.tsx", "utf8");
    expect(ui).toContain("최대 5건");
  });
});
