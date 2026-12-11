/**
 * HOME-06 홈 "최신 이야기" 화면 연결 — HOME-06-HOME-WIRE-20261128(계획 7·배정 22).
 * 실제 내보내기(loadLatestStories·getLatestStories·LatestStories·ProjectHome·LatestContentPage)를 고정 fixture로 실행한다.
 * LATEST-CONTENT(12-11): 최신 이야기는 홈에서 /latest-content로 옮겼다. 화면 연결 시험은 새 화면을 본다.
 * DB·네트워크·RSS·환경변수 없음. server-only는 빈 모듈, 공개 채널 피드는 not_configured로 바꾼다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicStorySummary } from "@/lib/content/types";

vi.mock("server-only", () => ({}));
vi.mock("@/server/public-feed", () => ({ getPublicChannelFeeds: async () => ({ status: "not_configured" }) }));
vi.mock("@/server/public-feed/latest-content", async () => {
  const m = await import("@/lib/content/latest-content");
  return { getLatestContent: async () => m.latestContentUnavailable("not_configured") };
});
const latest = vi.hoisted(() => ({ fail: false }));
vi.mock("@/server/public-feed/latest-stories", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/server/public-feed/latest-stories")>();
  return { ...m, getLatestStories: async (now?: Date) => { if (latest.fail) throw new Error("x"); return m.getLatestStories(now); } };
});

import { loadLatestStories, type LatestStoriesData } from "@/server/public-feed/latest-stories-core";
import { LatestStories } from "@/components/latest-stories";
import { ProjectHome } from "@/components/project-home";
import LatestContentPage from "@/app/latest-content/page";

const NOW = new Date("2026-11-28T03:00:00Z"); // KST 12:00
const story = (slug: string, publishedAt: string): PublicStorySummary =>
  ({ slug, title: `제목 ${slug}`, summary: "본문 발췌", publishedAt, authorLabel: "원더풀" }) as PublicStorySummary;
const load = (list: () => Promise<readonly PublicStorySummary[]>) => loadLatestStories({ listPublished: list }, NOW);
const render = (data: LatestStoriesData) => renderToStaticMarkup(createElement(LatestStories, { data, now: NOW }));
const cards = (h: string) => (h.match(/<li class="ds-post-card">/g) ?? []).length;
const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");

const BLOG_UNAPPROVED = "공식 블로그 주소는 확인 후 안내합니다.";
const STORIES_ERROR = "지금은 작심천일 이야기 목록을 불러오지 못했습니다. 글이 없다는 뜻은 아닙니다.";
const SOCIAL_LINE = "Threads·<wbr/>Instagram 소식은 공식 계정이 확인되면 이곳에 연결합니다.";

beforeEach(() => { latest.fail = false; });

describe("Backend 로더 결과 → LatestStories (fixture)", () => {
  it("채워진 목록: 최신순 3개·KST 날짜·발췌 없음, 블로그 미승인 안내, 전체 보기 있음, 블로그·계정 링크 없음", async () => {
    const d = await load(async () => [
      story("a", "2026-11-24T09:00:00+09:00"), story("b", "2026-11-27T00:30:00+09:00"),
      story("c", "2026-11-26T09:00:00+09:00"), story("d", "2026-11-25T09:00:00+09:00"),
    ]);
    const h = render(d);
    expect(cards(h)).toBe(3);
    expect([...h.matchAll(/href="\/stories\/([a-z]+)"/g)].map((m) => m[1])).toEqual(["b", "c", "d"]);
    expect(h).toContain("2026년 11월 27일");
    expect(h).not.toContain("본문 발췌");
    expect(h).toContain(BLOG_UNAPPROVED);
    expect(h).toContain('<p class="ds-latest-links"><a class="ds-text-link" href="/stories">이야기 전체 보기');
    expect(h).not.toMatch(/블로그에서 더 보기|blog\.naver\.com|threads\.net|instagram\.com/);
    expect(h).toContain(SOCIAL_LINE);
    expect(h).not.toMatch(/role="status"|aria-live/);
    expect(h).toMatch(/<article aria-labelledby="latest-site_story-[0-9a-f]{24}-title">/);
  });

  it("빈 목록: 카드·목록·링크 줄·전체 보기 없음, 블로그 미승인 안내와 계정 안내만", async () => {
    const h = render(await load(async () => []));
    expect(h).not.toContain("<ul");
    expect(h).not.toContain("ds-latest-links");
    expect(h).not.toContain("이야기 전체 보기");
    expect(h).not.toContain(STORIES_ERROR);
    expect(h).toContain(BLOG_UNAPPROVED);
    expect(h).toContain(SOCIAL_LINE);
  });

  it("이야기 읽기 실패: 이야기 오류 안내가 블로그 안내 앞, 카드·링크 줄 없음", async () => {
    const h = render(await load(async () => { throw new Error("db"); }));
    expect(cards(h)).toBe(0);
    expect(h.indexOf(STORIES_ERROR)).toBeGreaterThan(-1);
    expect(h.indexOf(STORIES_ERROR)).toBeLessThan(h.indexOf(BLOG_UNAPPROVED));
    expect(h).not.toContain("ds-latest-links");
  });

  it("전체 보기 조건은 hasPublishedStories를 그대로 따른다(카드 수와 무관)", async () => {
    const d = await load(async () => [story("a", "2026-11-27T00:00:00+09:00")]);
    expect(render({ ...d, hasPublishedStories: false })).not.toContain("이야기 전체 보기");
    expect(render({ ...d, items: [], hasPublishedStories: true })).toContain("이야기 전체 보기");
  });

  it("블로그 꺼짐 방어: blogProfileUrl null이면 블로그 항목이 와도 카드로 그리지 않는다", async () => {
    const d = await load(async () => []);
    const blogItem = { id: "f".repeat(24), source: "naver_blog" as const, title: "블로그 글", url: "https://blog.naver.com/awr7305/1", publishedAt: "2026-11-27T00:00:00.000Z" };
    const h = render({ ...d, items: [blogItem] });
    expect(cards(h)).toBe(0);
    expect(h).not.toContain("블로그 글");
  });
});

describe("최신콘텐츠 화면 연결: 위치·채널 목록 유지, 홈에서는 빠짐", () => {
  it("LatestContentPage: 머리 구역 다음 최신 이야기, 그 바로 뒤 채널별 공개 글(not_configured 안내)", async () => {
    const h = renderToStaticMarkup(await LatestContentPage({}));
    const titleAt = h.indexOf('<h1 id="latest-content-title">최신 이야기와 5채널 공개 글</h1>');
    const latestAt = h.indexOf('<section class="ds-section ds-container ds-latest" aria-labelledby="latest-title">');
    const channelsAt = h.indexOf('<section id="channels"');
    expect(titleAt).toBeGreaterThan(-1);
    expect(latestAt).toBeGreaterThan(titleAt);
    expect(channelsAt).toBeGreaterThan(latestAt);
    expect(h.slice(latestAt, channelsAt).match(/<section/g)).toHaveLength(1);
    expect(h).toContain("공개 콘텐츠 연동을 준비 중입니다");
    expect(h).toContain(BLOG_UNAPPROVED);
    expect(h.match(/<main/g)).toHaveLength(1);
    expect(h.match(/<h1/g)).toHaveLength(1);
  });

  it("LatestContentPage: 이야기 로더가 예외를 던지면 이야기 오류 안내, 채널 구역은 그대로", async () => {
    latest.fail = true;
    const h = renderToStaticMarkup(await LatestContentPage({}));
    expect(h).toContain(STORIES_ERROR);
    expect(h).toContain('<section id="channels"');
  });

  it("ProjectHome: 최신 이야기·채널 구역 없음, 첫 단추는 /latest-content", () => {
    const h = renderToStaticMarkup(createElement(ProjectHome, {}));
    expect(h).not.toContain("ds-latest");
    expect(h).not.toContain('id="channels"');
    expect(h).not.toContain("ds-channel-grid");
    expect(h).toContain('href="/latest-content"');
  });

  it("소스 검사: 공개 컴포넌트는 서버 모듈을 형식(import type)으로만 가져오고 'use client'가 아니다", () => {
    for (const p of ["src/components/latest-stories.tsx", "src/components/project-home.tsx", "src/components/latest-content-feed.tsx"]) {
      const src = read(p);
      const serverImports = src.split(/\r?\n/).filter((l) => /from ['"]@\/server\//.test(l));
      for (const l of serverImports) expect(l).toMatch(/^import type /);
      expect(src).not.toMatch(/["']use client["']/);
    }
    expect(read("src/app/latest-content/page.tsx")).toMatch(/from "@\/server\/public-feed\/latest-stories"/);
    expect(read("src/app/page.tsx")).not.toMatch(/latest-stories|getPublicChannelFeeds/);
  });
});
