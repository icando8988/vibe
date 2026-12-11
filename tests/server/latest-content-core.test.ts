// 최신콘텐츠 판정부(BE-LATEST-CONTENT-CONTRACT-20261211) — 합성 후보로 호스트·시각·승인·겹침·정렬·상한·채널 상태.
import { describe, expect, it } from "vitest";
import { loadLatestContent, latestContentId, normalizedUrl, type ChannelRead, type LatestContentCandidate } from "@/server/public-feed/latest-content-core";
import { LATEST_CONTENT_CHANNELS, LATEST_CONTENT_PER_CHANNEL, type LatestContentChannel } from "@/lib/content/latest-content";

const NOW = new Date("2026-12-11T00:00:00Z");
const c = (o: Partial<LatestContentCandidate> & { url: string }): LatestContentCandidate => ({
  source: "kit", ref: o.url, published_at: "2026-12-10T00:00:00+00:00", title: "제목", text: "본문", site: null, ...o,
});
const only = (ch: LatestContentChannel, rows: unknown[]) => async (x: LatestContentChannel): Promise<ChannelRead> => ({ rows: x === ch ? rows : [] });
const yes = () => true;

describe("최신콘텐츠 판정부", () => {
  it("읽기 키 없으면 모든 채널 not_configured", async () => {
    const r = await loadLatestContent({ readChannel: null }, NOW);
    expect(r.posts).toEqual([]);
    for (const ch of LATEST_CONTENT_CHANNELS) expect(r.channels[ch]).toEqual({ state: "not_configured" });
  });

  it("승인 주입 없으면 기본 비공개(ok 0), isApproved가 true가 아닌 값이면 비공개", async () => {
    const rows = [c({ url: "https://blog.naver.com/w/1" })];
    const a = await loadLatestContent({ readChannel: only("naver_blog", rows) }, NOW);
    expect(a.posts).toEqual([]);
    expect(a.channels.naver_blog).toEqual({ state: "ok", count: 0 });
    expect(a.excluded.naver_blog).toEqual({ not_approved: 1 });
    const b = await loadLatestContent({ readChannel: only("naver_blog", rows), isApproved: (() => "yes") as unknown as () => boolean }, NOW);
    expect(b.posts).toEqual([]);
  });

  it.each([
    ["threads", "https://www.threads.net/@w/post/1", true],
    ["threads", "https://threads.com/@w/post/1", true],
    ["threads", "https://evil.threads.net.example.com/x", false],
    ["instagram", "https://www.instagram.com/p/A/", true],
    ["instagram", "http://www.instagram.com/p/A/", false],
    ["naver_blog", "https://m.blog.naver.com/w/1", true],
    ["naver_blog", "https://blog.naver.com:8443/w/1", false],
    ["naver_blog", "https://user@blog.naver.com/w/1", false],
    ["tistory", "https://wonder.tistory.com/5", true],
    ["tistory", "https://www.tistory.com/5", false],
    ["tistory", "https://tistory.com/5", false],
    ["tistory", "https://a.b.tistory.com/5", false],
  ] as const)("호스트 %s %s → %s", async (ch, url, ok) => {
    const r = await loadLatestContent({ readChannel: only(ch, [c({ url })]), isApproved: yes }, NOW);
    expect(r.posts.length).toBe(ok ? 1 : 0);
  });

  it("워드프레스는 그 글의 사이트(blog_ref) 호스트와 같아야 함", async () => {
    const rows = [
      c({ url: "https://blog.wonder.com/a/", site: "https://blog.wonder.com" }),
      c({ url: "https://other.com/a/", site: "https://blog.wonder.com" }),
      c({ url: "https://blog.wonder.com/b/", site: null }),
      c({ url: "https://blog.wonder.com/c/", site: "http://blog.wonder.com" }),
    ];
    const r = await loadLatestContent({ readChannel: only("wordpress", rows), isApproved: yes }, NOW);
    expect(r.posts.map((p) => p.url)).toEqual(["https://blog.wonder.com/a/"]);
    expect(r.excluded.wordpress).toEqual({ url_not_allowed: 3 });
  });

  it("시각: 미래·2000년 전·형식 이상 제외, 시간대 없는 값 제외", async () => {
    const rows = [
      c({ url: "https://blog.naver.com/w/1", published_at: "2026-12-11T00:00:01Z" }),
      c({ url: "https://blog.naver.com/w/2", published_at: "1999-12-31T00:00:00Z" }),
      c({ url: "https://blog.naver.com/w/3", published_at: "2026-12-10T00:00:00" }),
      c({ url: "https://blog.naver.com/w/4", published_at: "어제" }),
      c({ url: "https://blog.naver.com/w/5", published_at: "2026-12-10 09:00:00+09" }),
    ];
    const r = await loadLatestContent({ readChannel: only("naver_blog", rows), isApproved: yes }, NOW);
    expect(r.posts.map((p) => [p.url, p.publishedAt])).toEqual([["https://blog.naver.com/w/5", "2026-12-10T00:00:00.000Z"]]);
    expect(r.excluded.naver_blog).toEqual({ time_invalid_or_future: 4 });
  });

  it("형식 이상 행 하나면 그 채널만 error(다른 채널은 그대로)", async () => {
    const read = async (x: LatestContentChannel): Promise<ChannelRead> =>
      x === "tistory" ? { rows: [{ source: "hub", ref: 1, url: "https://a.tistory.com/1", published_at: "2026-12-10T00:00:00Z" }] }
      : x === "naver_blog" ? { rows: [c({ url: "https://blog.naver.com/w/1" })] }
      : x === "threads" ? Promise.reject(new Error("x"))
      : { rows: [] };
    const r = await loadLatestContent({ readChannel: read, isApproved: yes }, NOW);
    expect(r.channels.tistory).toEqual({ state: "error" });
    expect(r.channels.threads).toEqual({ state: "error" });
    expect(r.channels.naver_blog).toEqual({ state: "ok", count: 1 });
    expect(r.channels.instagram).toEqual({ state: "ok", count: 0 });
  });

  it("같은 공개 주소(허브·키트, 끝 빗금·조각 차이)는 최신 하나만", async () => {
    const rows = [
      c({ source: "hub", ref: "h", url: "https://www.threads.net/@w/post/1", published_at: "2026-12-09T00:00:00Z" }),
      c({ source: "kit", ref: "k", url: "https://WWW.threads.net/@w/post/1/#x", published_at: "2026-12-10T00:00:00Z", text: "키트" }),
    ];
    const r = await loadLatestContent({ readChannel: only("threads", rows), isApproved: yes }, NOW);
    expect(r.posts.length).toBe(1);
    expect(r.posts[0]!.summary).toBe("키트");
    expect(r.posts[0]!.id).toBe(latestContentId("threads", normalizedUrl(new URL("https://www.threads.net/@w/post/1"))));
    expect(r.excluded.threads).toEqual({ duplicate_url: 1 });
  });

  it("다섯 채널 통합 최신순·같으면 id순·상한, DTO 칸은 여섯 개뿐, 승인 키 전달", async () => {
    const seen: string[] = [];
    const read = async (x: LatestContentChannel): Promise<ChannelRead> => ({
      rows: Array.from({ length: 20 }, (_, i) =>
        c({
          ref: `${x}-${i}`,
          url: x === "wordpress" ? `https://wp.example.com/${i}` : x === "tistory" ? `https://w.tistory.com/${i}` : x === "naver_blog" ? `https://blog.naver.com/w/${i}` : x === "threads" ? `https://www.threads.net/@w/post/${i}` : `https://www.instagram.com/p/${i}/`,
          site: x === "wordpress" ? "https://wp.example.com" : null,
          published_at: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
          title: "  제목\u200b  ",
          text: "가".repeat(300),
        }),
      ),
    });
    const r = await loadLatestContent({ readChannel: read, isApproved: (k) => (seen.push(`${k.channel}/${k.source}/${k.ref}`), true) }, NOW);
    expect(r.posts.length).toBe(5 * LATEST_CONTENT_PER_CHANNEL);
    for (let i = 1; i < r.posts.length; i++) {
      const a = r.posts[i - 1]!, b = r.posts[i]!;
      expect(a.publishedAt > b.publishedAt || (a.publishedAt === b.publishedAt && a.id < b.id)).toBe(true);
    }
    expect(Object.keys(r.posts[0]!).sort()).toEqual(["channel", "id", "publishedAt", "summary", "title", "url"]);
    expect(r.posts[0]!.title).toBe("제목");
    expect(Array.from(r.posts[0]!.summary!).length).toBe(160);
    expect(seen).toContain("wordpress/kit/wordpress-3");
    for (const ch of LATEST_CONTENT_CHANNELS) {
      expect(r.channels[ch]).toEqual({ state: "ok", count: LATEST_CONTENT_PER_CHANNEL });
      // 필터 결과 = 채널 count, 그 채널의 최신 것들
      const mine = r.posts.filter((p) => p.channel === ch);
      expect(mine.length).toBe(LATEST_CONTENT_PER_CHANNEL);
      expect(mine.at(-1)!.publishedAt).toBe(new Date(Date.UTC(2026, 10, 1 + 20 - LATEST_CONTENT_PER_CHANNEL)).toISOString());
    }
  });
});
