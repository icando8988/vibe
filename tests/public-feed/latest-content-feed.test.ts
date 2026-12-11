/**
 * LATEST-CONTENT(12-11) /latest-content "채널별 공개 글" 화면 시험 — 합성 자료는 이 시험 안에서만 쓴다.
 * 근거: Codex-master msg_39770159a540·msg_91f5a86ca275, AGY 시안 DESIGN-PUBLIC-LATEST-CONTENT-20261211(5절 채널당 12·전체 60),
 * Claude-back 계약 r2/R3(채널 상태 ok·error·not_configured, posts를 channel로 거르면 count와 같음).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LatestContentChannel, LatestContentChannelState, LatestContentData, LatestContentPost } from "@/lib/content/latest-content";
import { LATEST_CONTENT_CHANNELS, latestContentUnavailable } from "@/lib/content/latest-content";

vi.mock("server-only", () => ({}));
const pathname = vi.hoisted(() => ({ value: "/latest-content" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.value }));
// R4(Claude-back 12-12): 공개 읽기 진입점은 service_role client로 DB 함수 latest_content_candidates를 채널마다 부른다.
type Rpc = (fn: string, params: { p_channel: string; p_limit: number }) => Promise<{ data: unknown; error: unknown }>;
const service = vi.hoisted(() => ({ client: null as null | { rpc: Rpc } }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: () => service.client }));

import { LatestContentFeed, formatKstDate, parseLatestChannel, postHeading, visibleLatestPosts } from "@/components/latest-content-feed";
import { SiteHeader } from "@/components/site-header";
import { getLatestContent } from "@/server/public-feed/latest-content";

const NOW = new Date("2026-12-11T09:00:00Z");
const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const okAll = (): Record<LatestContentChannel, LatestContentChannelState> =>
  Object.fromEntries(LATEST_CONTENT_CHANNELS.map((c) => [c, { state: "ok", count: 0 }])) as Record<LatestContentChannel, LatestContentChannelState>;
const HOST: Record<LatestContentChannel, string> = { threads: "www.threads.com", instagram: "www.instagram.com", naver_blog: "blog.naver.com", tistory: "wonder.tistory.com", wordpress: "blog.example.com" };
let n = 0;
const post = (channel: LatestContentChannel, publishedAt: string, extra: Partial<LatestContentPost> = {}): LatestContentPost => {
  n += 1;
  const id = n.toString(16).padStart(24, "0");
  return { id, channel, title: `제목 ${n}`, summary: `요약 ${n}`, url: `https://${HOST[channel]}/p/${n}`, publishedAt, ...extra };
};
const data = (posts: LatestContentPost[], channels = okAll()): LatestContentData => {
  for (const c of LATEST_CONTENT_CHANNELS) {
    const s = channels[c];
    if (s.state === "ok") channels[c] = { state: "ok", count: posts.filter((p) => p.channel === c).length };
  }
  return { posts, channels };
};
const render = (d: LatestContentData, channel: LatestContentChannel | null = null) =>
  renderToStaticMarkup(createElement(LatestContentFeed, { data: d, channel, now: NOW })).replace(/<!-- -->/g, "");
const rows = (h: string) => (h.match(/<li class="ds-lc-item">/g) ?? []).length;
const chip = (h: string, label: string) => h.match(new RegExp(`<a class="ds-lc-chip"[^>]*>${label}(?: (\\d+))?</a>`))?.[1];

const sample = () => [
  post("threads", "2026-12-11T01:00:00Z", { title: null, summary: "쓰레드 본문 한 줄" }),
  post("naver_blog", "2026-12-10T01:00:00Z"),
  post("instagram", "2026-12-09T01:00:00Z", { title: null, summary: null }),
  post("tistory", "2026-12-08T01:00:00Z"),
  post("wordpress", "2026-12-07T01:00:00Z"),
  post("threads", "2026-12-06T01:00:00Z"),
];

describe("정상 목록", () => {
  it("다섯 채널 통합 최신순, 배지·KST 날짜·제목·요약·새 창 원문 링크", () => {
    const ps = sample();
    const h = render(data(ps));
    expect(rows(h)).toBe(6);
    const order = [...h.matchAll(/class="ds-lc-ch ds-lc-ch--([a-z_]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(["threads", "naver_blog", "instagram", "tistory", "wordpress", "threads"]);
    expect(h).toContain('<time class="ds-lc-date" dateTime="2026-12-11T01:00:00Z">2026.12.11</time>');
    const naver = ps.find((p) => p.channel === "naver_blog")!;
    expect(h).toContain(`<a class="ds-lc-link" href="${naver.url}" target="_blank" rel="noopener noreferrer" aria-label="네이버 블로그 원문 보기: ${naver.title} (새 창)">원문 보기 <span aria-hidden="true">↗</span></a>`);
    expect(h).toContain('<h3 class="ds-lc-title">쓰레드 본문 한 줄</h3>');
    expect(h).toContain('<h3 class="ds-lc-title">인스타 공개 글</h3>');
    expect(h).not.toMatch(/role="(status|alert)"/); // 서버가 그리는 고정 안내(H04)
  });

  it("제목 대체 규칙: 제목 → 요약(요약 줄 생략) → '{채널} 공개 글'", () => {
    expect(postHeading(post("wordpress", "2026-12-01T00:00:00Z", { title: " 글 ", summary: "요" }))).toEqual({ heading: "글", excerpt: "요" });
    expect(postHeading(post("threads", "2026-12-01T00:00:00Z", { title: null, summary: "본문" }))).toEqual({ heading: "본문", excerpt: null });
    expect(postHeading(post("tistory", "2026-12-01T00:00:00Z", { title: "  ", summary: null }))).toEqual({ heading: "티스토리 공개 글", excerpt: null });
  });

  it("칩 개수 = 화면 행 수(전체·채널마다), 선택 칩만 aria-current", () => {
    const d = data(sample());
    const all = render(d);
    expect(Number(chip(all, "전체"))).toBe(rows(all));
    for (const [c, label] of [["threads", "쓰레드"], ["instagram", "인스타"], ["naver_blog", "네이버 블로그"], ["tistory", "티스토리"], ["wordpress", "워드프레스"]] as const) {
      const h = render(d, c);
      expect(Number(chip(h, label))).toBe(rows(h));
      expect(rows(h)).toBe(d.posts.filter((p) => p.channel === c).length);
      expect(h.match(/aria-current="true"/g)).toHaveLength(1);
      expect(h).toContain(`aria-current="true" href="/latest-content?channel=${c}#channels"`);
    }
    expect(all).toContain('aria-current="true" href="/latest-content#channels"');
  });

  it("채널마다 12개 × 5 = 60개를 자르지 않고 모두 그린다", () => {
    const ps = LATEST_CONTENT_CHANNELS.flatMap((c, i) => Array.from({ length: 12 }, (_, k) => post(c, new Date(Date.UTC(2026, 10, 1 + k, i)).toISOString())));
    const h = render(data(ps));
    expect(rows(h)).toBe(60);
    expect(chip(h, "전체")).toBe("60");
  });

  it("형식 방어선: 모르는 채널·https 아님·잘못된 시각·미래·같은 id는 숨김", () => {
    const good = post("threads", "2026-12-10T00:00:00Z");
    const ps = [
      good,
      { ...good },
      post("wordpress", "2026-12-10T00:00:00Z", { url: "http://blog.example.com/x" }),
      post("tistory", "2026-12-10T00:00:00Z", { url: "javascript:alert(1)" }),
      post("instagram", "아님"),
      post("naver_blog", "2026-12-12T00:00:00Z"),
      { ...post("threads", "2026-12-10T00:00:00Z"), channel: "x" as LatestContentChannel },
    ];
    expect(visibleLatestPosts({ posts: ps, channels: okAll() }, NOW).map((p) => p.id)).toEqual([good.id]);
    const h = render({ posts: ps, channels: okAll() });
    expect(rows(h)).toBe(1);
    expect(h).not.toContain("javascript:");
  });
});

describe("상태 네 가지와 일부 실패", () => {
  it("R4 공개 읽기 진입점: 연결 없으면 전체 준비 중, 연결되면 발행 확인 글 자동 노출·다섯 채널 ok·한 채널 실패는 그 채널만", async () => {
    service.client = null;
    expect(await getLatestContent(NOW)).toEqual(latestContentUnavailable("not_configured"));

    const calls: string[] = [];
    service.client = {
      rpc: async (fn, { p_channel }) => {
        calls.push(`${fn}:${p_channel}`);
        if (p_channel === "instagram") return { data: null, error: { code: "XX000" } };
        if (p_channel !== "naver_blog") return { data: [], error: null };
        return { data: [{ source: "hub", ref: "t1", url: "https://blog.naver.com/wonder/1", published_at: "2026-12-10T00:00:00+00:00", title: "네이버 글", text: "요약", site: null }], error: null };
      },
    };
    const result = await getLatestContent(NOW);
    expect(calls.sort()).toEqual(LATEST_CONTENT_CHANNELS.map((c) => `latest_content_candidates:${c}`).sort());
    expect(result.posts.map((x) => [x.channel, x.title, x.url, x.publishedAt])).toEqual([["naver_blog", "네이버 글", "https://blog.naver.com/wonder/1", "2026-12-10T00:00:00.000Z"]]);
    expect(result.channels).toEqual({ ...okAll(), naver_blog: { state: "ok", count: 1 }, instagram: { state: "error" } });
    expect(render(result, "naver_blog")).toContain("https://blog.naver.com/wonder/1");
    expect(render(result, "tistory")).not.toContain("준비 중");
    expect(rows(render(result, "tistory"))).toBe(0);
    service.client = null;
  });

  it("전체 not_configured → '연동 준비 중', 목록·칩 없음", () => {
    const h = render(latestContentUnavailable("not_configured"));
    expect(h).toContain("공개 콘텐츠 연동을 준비 중입니다");
    expect(h).not.toContain("ds-lc-chip");
  });

  it("전체 error → '불러오지 못했습니다' 경고 + 다시 불러오기, 글 없다는 뜻 아님", () => {
    const h = render(latestContentUnavailable("error"), "tistory");
    expect(h).toContain('class="ds-notice ds-notice--warning"');
    expect(h).toContain("최신콘텐츠를 불러오지 못했습니다");
    expect(h).toContain("글이 없다는 뜻은 아닙니다");
    expect(h).toContain('href="/latest-content?channel=tistory#channels">다시 불러오기</a>');
  });

  it("전체 ok 0건 → 빈 안내(가운뎃점은 앞 낱말과 묶음)", () => {
    const h = render(data([]));
    expect(h).toContain("아직 발행이 확인된 공개 글이 없습니다");
    expect(h).toContain('<span class="ds-nowrap">쓰레드·</span><span class="ds-nowrap">인스타·</span>네이버 <span class="ds-nowrap">블로그·</span><span class="ds-nowrap">티스토리·</span>워드프레스');
    expect(h).not.toContain("ds-lc-chip");
  });

  it("선택 채널 0건 → 칩 유지 + 선택 채널 빈 안내 + 전체 보기", () => {
    const h = render(data(sample().filter((p) => p.channel !== "wordpress")), "wordpress");
    expect(h).toContain("ds-lc-chip");
    expect(chip(h, "워드프레스")).toBe("0");
    expect(h).toContain("선택한 채널에 아직 발행이 확인된 글이 없습니다");
    expect(h).toContain('href="/latest-content#channels">전체 보기</a>');
    expect(rows(h)).toBe(0);
  });

  it("전체 보기 0건 + 일부 채널 준비 중(운영 12-12 모양) → '선택한 채널' 문구·자기 자신 '전체 보기' 링크 없이 전체 빈 안내", () => {
    const ch = okAll();
    for (const c of ["threads", "instagram", "tistory", "wordpress"] as const) ch[c] = { state: "not_configured" };
    const d = data([], ch);
    const h = render(d);
    expect(h).toContain("ds-lc-chip");
    expect(chip(h, "전체")).toBe("0");
    expect(chip(h, "네이버 블로그")).toBe("0");
    expect(h).toContain("일부 채널(쓰레드, 인스타, 티스토리, 워드프레스)은 공개 글 연동을 준비 중입니다.");
    expect(h).toContain("아직 발행이 확인된 공개 글이 없습니다");
    expect(h).not.toContain("선택한 채널");
    expect(h).not.toContain(">전체 보기</a>");
    expect(rows(h)).toBe(0);
    const failed = okAll();
    failed.instagram = { state: "error" };
    const hf = render(data([], failed));
    expect(hf).toContain("일부 채널(인스타)을 불러오지 못해 나머지 채널 글만 보여 드립니다.");
    expect(hf).toContain("아직 발행이 확인된 공개 글이 없습니다");
    expect(hf).not.toContain(">전체 보기</a>");
    const sel = render(d, "naver_blog");
    expect(sel).toContain("선택한 채널에 아직 발행이 확인된 글이 없습니다");
    expect(sel).toContain('href="/latest-content#channels">전체 보기</a>');
  });

  it("일부 채널 error → 나머지 글은 그대로 + 한 줄 안내, 실패 채널 칩은 개수 없음, 실패 채널 선택 시 '불러오지 못함'", () => {
    const ch = okAll();
    ch.instagram = { state: "error" };
    ch.tistory = { state: "error" };
    const d = data(sample().filter((p) => p.channel !== "instagram" && p.channel !== "tistory"), ch);
    const h = render(d);
    expect(rows(h)).toBe(4);
    expect(h).toContain("일부 채널(인스타, 티스토리)을 불러오지 못해 나머지 채널 글만 보여 드립니다.");
    expect(chip(h, "인스타")).toBeUndefined();
    expect(h).toMatch(/<a class="ds-lc-chip"[^>]*>인스타<\/a>/);
    const sel = render(d, "instagram");
    expect(sel).toContain("인스타 글을 불러오지 못했습니다");
    expect(sel).toContain("글이 없다는 뜻은 아닙니다");
    expect(sel).not.toContain("선택한 채널에 아직");
  });
});

describe("주소·날짜·메뉴", () => {
  it("channel 값: 알려진 채널만, 배열이면 첫 값, 나머지는 전체", () => {
    expect(parseLatestChannel("naver_blog")).toBe("naver_blog");
    expect(parseLatestChannel(["tistory", "threads"])).toBe("tistory");
    for (const v of [undefined, "", "blog", "THREADS", "__proto__"]) expect(parseLatestChannel(v)).toBeNull();
  });

  it("날짜는 KST(UTC 15시 이후는 다음 날), 틀린 값은 null", () => {
    expect(formatKstDate("2026-12-10T15:30:00Z")).toBe("2026.12.11");
    expect(formatKstDate("2026-12-10T14:59:00Z")).toBe("2026.12.10");
    expect(formatKstDate("x")).toBeNull();
  });

  it("상단 메뉴: '도전 이야기' 바로 다음 '최신콘텐츠', 지금 화면만 aria-current=page", () => {
    pathname.value = "/latest-content";
    const h = renderToStaticMarkup(createElement(SiteHeader));
    const labels = [...h.matchAll(/<a [^>]*href="(\/[a-z-]*)"[^>]*>([^<]+)<\/a>/g)].map((m) => m[2]);
    expect(labels).toEqual(["본문 바로가기", "도전 이야기", "최신콘텐츠", "이야기 목록", "참여 안내", "책 준비 안내", "로그인/가입"].filter((l) => l !== "본문 바로가기"));
    expect(h).toContain('<a aria-current="page" href="/latest-content">최신콘텐츠</a>');
    expect(h.match(/aria-current/g)).toHaveLength(1);
    pathname.value = "/stories";
    expect(renderToStaticMarkup(createElement(SiteHeader))).toContain('<a aria-current="page" href="/stories">이야기 목록</a>');
    pathname.value = "/";
    expect(renderToStaticMarkup(createElement(SiteHeader))).not.toContain("aria-current");
  });

  it("소스: 화면 부품은 서버 모듈을 부르지 않고 'use client'가 아니며, 새 화면은 force-dynamic", () => {
    const feed = read("src/components/latest-content-feed.tsx");
    expect(feed).not.toMatch(/from ['"]@\/server\//);
    expect(feed).not.toMatch(/["']use client["']/);
    const page = read("src/app/latest-content/page.tsx");
    expect(page).toContain('export const dynamic = "force-dynamic";');
    expect(page).toContain('from "@/server/public-feed/latest-content"');
    expect(page).not.toMatch(/service_role|createClient|@supabase/);
  });
});
