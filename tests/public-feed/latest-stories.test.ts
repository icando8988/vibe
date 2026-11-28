/**
 * HOME-06-LATEST-STORIES-PHASE1-20261128 — 홈 "최신 이야기" 1단계 로더·정규화 fixture 시험(CC-BACKEND-01).
 * 주입 저장소와 고정 fixture만 쓴다. DB·네트워크·환경변수·브라우저 없음. 진입점은 server-only를 빈 모듈로 바꿔 실제 빈 저장소로 실행한다.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { PublicStorySummary } from "@/lib/content/types";
import {
  dedupeNaverPostUrls,
  LATEST_STORIES_LIMIT,
  latestStoryId,
  loadLatestStories,
  normalizeNaverPostUrl,
  orderLatest,
  siteStoryItem,
  toUtcInstant,
  type LatestStoriesData,
  type LatestStory,
} from "@/server/public-feed/latest-stories-core";

vi.mock("server-only", () => ({}));
const fetchSpy = vi.spyOn(globalThis, "fetch");
afterAll(() => expect(fetchSpy).not.toHaveBeenCalled());

const NOW = new Date("2026-11-28T12:00:00.000Z");
const BLOG = "awr7305";

function story(slug: string, publishedAt: unknown, title: unknown = `제목 ${slug}`): PublicStorySummary {
  return { slug, title, summary: "요약", publishedAt, authorLabel: "작심천일" } as PublicStorySummary;
}
const repo = (list: unknown) => ({ listPublished: async () => list as PublicStorySummary[] });
const DISABLED_BLOG = { blog: { kind: "not_configured" }, blogProfileUrl: null } as const;

describe("빈 목록·읽기 실패", () => {
  it("빈 저장소: items 없음, stories ok, 전체 보기 없음, 블로그는 꺼짐", async () => {
    expect(await loadLatestStories(repo([]), NOW)).toEqual({ ...DISABLED_BLOG, items: [], stories: "ok", hasPublishedStories: false });
  });

  it("공개 자격을 통과한 항목이 하나도 없으면(모두 형식 이상) ok이지만 hasPublishedStories false", async () => {
    const d = await loadLatestStories(repo([story("a", "2026-11-01T00:00:00"), story("Bad_Slug", "2026-11-01T00:00:00Z")]), NOW);
    expect(d).toEqual({ ...DISABLED_BLOG, items: [], stories: "ok", hasPublishedStories: false });
  });

  it.each([
    ["예외", { listPublished: async () => { throw new Error("db down"); } }],
    ["동기 예외", { listPublished: () => { throw new Error("boom"); } }],
    ["배열 아님", repo({ rows: [] })],
    ["null", repo(null)],
  ])("읽기 실패(%s) → stories error, 블로그 상태는 그대로 not_configured", async (_n, deps) => {
    const d = await loadLatestStories(deps as never, NOW);
    expect(d).toEqual({ ...DISABLED_BLOG, items: [], stories: "error", hasPublishedStories: false });
  });
});

describe("결정적 상위 3개", () => {
  const fixtures = [
    story("oldest", "2026-11-01T00:00:00Z"),
    story("newest", "2026-11-27T23:00:00+09:00"),
    story("tie-b", "2026-11-20T09:00:00+09:00"), // 2026-11-20T00:00:00Z
    story("tie-a", "Fri, 20 Nov 2026 00:00:00 GMT"), // 같은 순간, 다른 표기
    story("mid", "2026-11-10T00:00:00Z"),
  ];

  it("publishedAt 내림차순 → 같은 순간은 id 오름차순, 최대 3개", async () => {
    const d = await loadLatestStories(repo(fixtures), NOW);
    const tieIds = ["tie-a", "tie-b"].map((s) => ({ s, id: latestStoryId("site_story", `/stories/${s}`) })).sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(d.items.map((i) => i.url)).toEqual(["/stories/newest", ...tieIds.map((t) => `/stories/${t.s}`)]);
    expect(d.items).toHaveLength(LATEST_STORIES_LIMIT);
    expect(d.hasPublishedStories).toBe(true);
    expect(d.stories).toBe("ok");
  });

  it("입력 순서를 바꿔도 결과가 같다(모든 회전·역순)", async () => {
    const want = (await loadLatestStories(repo(fixtures), NOW)).items;
    const orders = [[...fixtures].reverse(), ...fixtures.map((_, k) => [...fixtures.slice(k), ...fixtures.slice(0, k)])];
    for (const o of orders) expect((await loadLatestStories(repo(o), NOW)).items).toEqual(want);
  });

  it("항목 모양: 불투명 id·site_story·정리된 제목·내부 경로·UTC ISO. 요약·작성자는 넘기지 않는다", async () => {
    const [first] = (await loadLatestStories(repo([story("only", "2026-11-27T23:00:00+09:00", "  공백​ 정리 ")]), NOW)).items;
    expect(first).toEqual({
      id: latestStoryId("site_story", "/stories/only"),
      source: "site_story",
      title: "공백 정리",
      url: "/stories/only",
      publishedAt: "2026-11-27T14:00:00.000Z",
    });
    expect(first?.id).toMatch(/^[0-9a-f]{24}$/);
  });

  it("orderLatest: 같은 순간이면 site_story가 naver_blog보다 앞, 같은 id는 한 번만", () => {
    const at = "2026-11-20T00:00:00.000Z";
    const blog: LatestStory = { id: "000", source: "naver_blog", title: "b", url: "https://blog.naver.com/awr7305/1", publishedAt: at };
    const site: LatestStory = { id: "fff", source: "site_story", title: "s", url: "/stories/s", publishedAt: at };
    expect(orderLatest([blog, site, site]).map((i) => i.id)).toEqual(["fff", "000"]);
    expect(orderLatest([blog, site], 1).map((i) => i.id)).toEqual(["fff"]);
  });

  it("공개 이야기가 3개보다 많아도 hasPublishedStories는 true, items는 3개", async () => {
    const many = Array.from({ length: 7 }, (_, i) => story(`s-${i}`, `2026-11-0${i + 1}T00:00:00Z`));
    const d = await loadLatestStories(repo(many), NOW);
    expect(d.items.map((i) => i.url)).toEqual(["/stories/s-6", "/stories/s-5", "/stories/s-4"]);
    expect(d.hasPublishedStories).toBe(true);
  });
});

describe("KST 자정 경계: 명시적 오프셋을 보존해 UTC 전체 시각으로", () => {
  const kst = (iso: string) =>
    new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

  it.each([
    ["2026-11-28T00:30:00+09:00", "2026-11-27T15:30:00.000Z", "2026년 11월 28일 00:30"],
    ["2026-11-28T00:00:00+09:00", "2026-11-27T15:00:00.000Z", "2026년 11월 28일 00:00"],
    ["Sat, 28 Nov 2026 00:30:00 +0900", "2026-11-27T15:30:00.000Z", "2026년 11월 28일 00:30"],
    ["28 Nov 2026 08:59 +0900", "2026-11-27T23:59:00.000Z", "2026년 11월 28일 08:59"],
    ["2026-11-27T23:59:59.999+09:00", "2026-11-27T14:59:59.999Z", "2026년 11월 27일 23:59"],
    ["2026-11-27T15:00:00Z", "2026-11-27T15:00:00.000Z", "2026년 11월 28일 00:00"],
  ])("%s → %s (화면 %s)", (raw, utc, shown) => {
    const got = toUtcInstant(raw, NOW);
    expect(got).toBe(utc);
    expect(kst(got as string)).toBe(shown);
  });

  it("UTC 날짜로 자르지 않는다: +0900 00:30 글이 전날 날짜 문자열로 바뀌지 않는다", async () => {
    const [it0] = (await loadLatestStories(repo([story("midnight", "2026-11-28T00:30:00+09:00")]), NOW)).items;
    expect(it0?.publishedAt).toBe("2026-11-27T15:30:00.000Z");
    expect(it0?.publishedAt).not.toBe("2026-11-27");
    expect(kst(it0?.publishedAt as string)).toBe("2026년 11월 28일 00:30");
  });

  it("다른 오프셋 표기(-05:00, +05:45, 소수점 9자리)도 정확히 환산", () => {
    expect(toUtcInstant("2026-11-27T19:00:00-05:00", NOW)).toBe("2026-11-28T00:00:00.000Z");
    expect(toUtcInstant("2026-11-28T05:45:00+05:45", NOW)).toBe("2026-11-28T00:00:00.000Z");
    expect(toUtcInstant("2026-11-28T00:00:00.123456789Z", NOW)).toBe("2026-11-28T00:00:00.123Z");
  });
});

describe("잘못된 날짜·미래 날짜 제외", () => {
  it.each([
    ["시간대 없음", "2026-11-28T00:30:00"],
    ["날짜만", "2026-11-28"],
    ["KST 글자 표기", "Sat, 28 Nov 2026 00:30:00 KST"],
    ["2월 30일", "2026-02-30T00:00:00Z"],
    ["13월", "2026-13-01T00:00:00Z"],
    ["24시", "2026-11-01T24:00:00Z"],
    ["60초", "2026-11-01T00:00:60Z"],
    ["오프셋 +15:00", "2026-11-01T00:00:00+15:00"],
    ["오프셋 분 60", "2026-11-01T00:00:00+09:60"],
    ["콜론 없는 ISO 오프셋", "2026-11-01T00:00:00+0900"],
    ["RFC 콜론 오프셋", "Sun, 01 Nov 2026 00:00:00 +09:00"],
    ["2000년 이전", "1999-12-31T23:59:59Z"],
    ["빈 문자열", ""],
    ["아무 글자", "어제"],
    ["너무 긺", `2026-11-01T00:00:00Z${" ".repeat(60)}`],
  ])("%s → null", (_n, raw) => {
    expect(toUtcInstant(raw, NOW)).toBeNull();
  });

  it.each([[null], [undefined], [1764288000000], [new Date("2026-11-01T00:00:00Z")]])("문자열 아님(%s) → null", (raw) => {
    expect(toUtcInstant(raw, NOW)).toBeNull();
  });

  it("미래는 1밀리초라도 제외, 정확히 now는 포함", () => {
    expect(toUtcInstant("2026-11-28T12:00:00.001Z", NOW)).toBeNull();
    expect(toUtcInstant("2026-11-28T21:00:00+09:00", NOW)).toBe("2026-11-28T12:00:00.000Z");
  });

  it("로더: 날짜가 잘못되거나 미래인 이야기·잘못된 slug·빈 제목은 빠지고 나머지만", async () => {
    const d = await loadLatestStories(
      repo([
        story("ok", "2026-11-01T00:00:00Z"),
        story("future", "2026-11-28T12:00:01Z"),
        story("no-tz", "2026-11-01T00:00:00"),
        story("bad-date", "2026-02-30T00:00:00Z"),
        story("../evil", "2026-11-01T00:00:00Z"),
        story("UPPER", "2026-11-01T00:00:00Z"),
        story("blank", "2026-11-01T00:00:00Z", " ​‮ "),
        story("not-string", "2026-11-01T00:00:00Z", 42),
      ]),
      NOW,
    );
    expect(d.items.map((i) => i.url)).toEqual(["/stories/ok"]);
    expect(d.hasPublishedStories).toBe(true);
  });

  it("siteStoryItem: 긴 제목은 199자 + …(코드포인트 기준)", () => {
    const item = siteStoryItem(story("long", "2026-11-01T00:00:00Z", "가".repeat(250)), NOW);
    expect(Array.from(item?.title ?? "")).toHaveLength(200);
    expect(item?.title.endsWith("…")).toBe(true);
  });
});

describe("네이버 글 주소 정규화(같은 블로그만, 격리 함수)", () => {
  const CANON = "https://blog.naver.com/awr7305/223000000001";

  it.each([
    ["기본", CANON],
    ["끝 빗금", `${CANON}/`],
    ["모바일 호스트", "https://m.blog.naver.com/awr7305/223000000001"],
    ["추적 쿼리", `${CANON}?fromRss=true&trackingCode=rss`],
    ["조각", `${CANON}#comment`],
    ["호스트 대문자", "https://BLOG.Naver.com/awr7305/223000000001"],
    ["명시적 443", "https://blog.naver.com:443/awr7305/223000000001"],
    ["PostView.naver", "https://blog.naver.com/PostView.naver?blogId=awr7305&logNo=223000000001"],
    ["PostView.nhn 순서 바뀜", "https://m.blog.naver.com/PostView.nhn?logNo=223000000001&blogId=awr7305&from=rss"],
  ])("%s → 정규형", (_n, raw) => {
    expect(normalizeNaverPostUrl(raw, BLOG)).toBe(CANON);
  });

  it.each([
    ["다른 블로그", "https://blog.naver.com/someone/223000000001"],
    ["대소문자 다른 id", "https://blog.naver.com/AWR7305/223000000001"],
    ["id 접두만 같음", "https://blog.naver.com/awr73050/223000000001"],
    ["PostView 다른 blogId", "https://blog.naver.com/PostView.naver?blogId=someone&logNo=223000000001"],
    ["PostView blogId 두 개", "https://blog.naver.com/PostView.naver?blogId=awr7305&blogId=someone&logNo=1"],
    ["PostView logNo 두 개", "https://blog.naver.com/PostView.naver?blogId=awr7305&logNo=1&logNo=2"],
    ["PostView 경로 대소문자", "https://blog.naver.com/postview.naver?blogId=awr7305&logNo=1"],
    ["점 세그먼트로 다른 블로그", "https://blog.naver.com/awr7305/../someone/223000000001"],
    ["퍼센트 인코딩 id", "https://blog.naver.com/awr%37305/223000000001"],
  ])("다른 블로그 거절: %s", (_n, raw) => {
    expect(normalizeNaverPostUrl(raw, BLOG)).toBeNull();
  });

  it.each([
    ["http", "http://blog.naver.com/awr7305/223000000001"],
    ["사용자 정보", "https://user@blog.naver.com/awr7305/223000000001"],
    ["다른 포트", "https://blog.naver.com:8443/awr7305/223000000001"],
    ["끝 점 호스트", "https://blog.naver.com./awr7305/223000000001"],
    ["하위 도메인 흉내", "https://blog.naver.com.evil.example/awr7305/223000000001"],
    ["다른 네이버 호스트", "https://cafe.naver.com/awr7305/223000000001"],
    ["줄바꿈 숨김", "https://blog.naver.com/awr7305/2230\n00000001"],
    ["탭", "https://blog.naver.com/awr7305/\t223000000001"],
    ["앞 공백", " https://blog.naver.com/awr7305/223000000001"],
    ["앞자리 0", "https://blog.naver.com/awr7305/0223000000001"],
    ["숫자 아님", "https://blog.naver.com/awr7305/abc"],
    ["21자리", `https://blog.naver.com/awr7305/${"1".repeat(21)}`],
    ["경로 더 깊음", "https://blog.naver.com/awr7305/223000000001/extra"],
    ["글 번호 없음", "https://blog.naver.com/awr7305"],
    ["상대 경로", "/awr7305/223000000001"],
    ["javascript", "javascript:alert(1)"],
    ["너무 긺", `${CANON}?q=${"a".repeat(2048)}`],
  ])("형식 거절: %s", (_n, raw) => {
    expect(normalizeNaverPostUrl(raw, BLOG)).toBeNull();
  });

  it.each([[null], [undefined], [42], [{ href: CANON }]])("문자열 아님(%s) → null", (raw) => {
    expect(normalizeNaverPostUrl(raw, BLOG)).toBeNull();
  });

  it.each([[""], ["AWR7305"], ["awr 7305"], ["../x"], ["a".repeat(51)]])("허용 id 형식 이상(%j)이면 어떤 주소도 통과하지 않음", (id) => {
    expect(normalizeNaverPostUrl(CANON, id)).toBeNull();
    expect(normalizeNaverPostUrl(`https://blog.naver.com/${id}/1`, id)).toBeNull();
  });

  it("중복 제거: 입력 순서 유지, 같은 정규형은 처음 것만, 다른 블로그·형식 이상은 빠짐", () => {
    const got = dedupeNaverPostUrls(
      [
        "https://m.blog.naver.com/awr7305/2?fromRss=true",
        "https://blog.naver.com/someone/9",
        "https://blog.naver.com/awr7305/1",
        "https://blog.naver.com/PostView.naver?blogId=awr7305&logNo=2",
        null,
        "https://blog.naver.com/awr7305/1/",
        "https://blog.naver.com/awr7305/3#x",
      ],
      BLOG,
    );
    expect(got).toEqual(["https://blog.naver.com/awr7305/2", "https://blog.naver.com/awr7305/1", "https://blog.naver.com/awr7305/3"]);
    expect(dedupeNaverPostUrls([], BLOG)).toEqual([]);
  });
});

describe("블로그 꺼짐(1단계): 외부 출처를 켤 길 없음", () => {
  it("어떤 입력이든 blog not_configured, blogProfileUrl null, naver_blog 항목 없음", async () => {
    const inputs = [[], [story("a", "2026-11-01T00:00:00Z")], null];
    for (const list of inputs) {
      const d: LatestStoriesData = await loadLatestStories(repo(list), NOW);
      expect(d.blog).toEqual({ kind: "not_configured" });
      expect(d.blogProfileUrl).toBeNull();
      expect(d.items.every((i) => i.source === "site_story")).toBe(true);
    }
  });

  it("주입 면에 블로그 입력이 있어도 무시한다(로더는 listPublished만 부른다)", async () => {
    const extra = { listPublished: async () => [story("a", "2026-11-01T00:00:00Z")], blogItems: [{ url: "https://blog.naver.com/awr7305/1" }], blogProfileUrl: "https://blog.naver.com/awr7305" };
    const d = await loadLatestStories(extra as never, NOW);
    expect(d.blogProfileUrl).toBeNull();
    expect(d.items.map((i) => i.source)).toEqual(["site_story"]);
  });

  it("소스 검사: 판정 모듈·진입점에 네트워크·env·DB 호출이 없고 진입점은 server-only", () => {
    const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../src/server/public-feed/${p}`, import.meta.url)), "utf8");
    const core = read("latest-stories-core.ts");
    const entry = read("latest-stories.ts");
    for (const src of [core, entry]) {
      expect(src).not.toMatch(/\bfetch\s*\(/);
      expect(src).not.toMatch(/process\.env/);
      expect(src).not.toMatch(/supabase|createSupabase|\.rpc\(|from\(["']distribution/);
      expect(src).not.toMatch(/node:(https?|net|dns)/);
    }
    expect(entry).toMatch(/^import "server-only";$/m);
    expect(core).not.toMatch(/server-only/);
  });

  it("진입점 getLatestStories: 실제 앱 저장소(현재 빈 목록)로 ok·0건·블로그 꺼짐", async () => {
    const { getLatestStories } = await import("@/server/public-feed/latest-stories");
    expect(await getLatestStories(NOW)).toEqual({ ...DISABLED_BLOG, items: [], stories: "ok", hasPublishedStories: false });
  });
});
