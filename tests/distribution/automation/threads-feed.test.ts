import { describe, expect, it } from "vitest";
import { extractArticleLinks, looksLikeFeed, parseFeed, plainText, rewriteToScrapableListingUrl } from "@/server/distribution/automation/threads/feed";

const RSS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>채널</title>
<item><title><![CDATA[첫 글 &amp; 소식]]></title><link>https://news.example.com/a/12345</link><description><![CDATA[<p>요약 <b>굵게</b></p><script>alert(1)</script>]]></description><pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>둘째</title><link>/b/67890</link></item>
<item><title></title><link>https://news.example.com/c</link></item>
</channel></rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>아톰 글</title><link rel="alternate" href="https://blog.example.com/p/1"/><summary>짧은 요약</summary><updated>2026-12-01T10:00:00Z</updated></entry></feed>`;

describe("피드 해석", () => {
  it("RSS 항목: 제목·주소·요약·날짜, 상대 주소 풀기, 제목 없는 항목 빼기, 태그·스크립트 걷기", () => {
    const items = parseFeed(RSS, "https://news.example.com/rss");
    expect(items).toEqual([
      { title: "첫 글 & 소식", url: "https://news.example.com/a/12345", summary: "요약 굵게", date: "2026-12-02" },
      { title: "둘째", url: "https://news.example.com/b/67890", summary: "", date: null },
    ]);
  });

  it("Atom 항목", () => {
    expect(parseFeed(ATOM, "https://blog.example.com/feed")).toEqual([{ title: "아톰 글", url: "https://blog.example.com/p/1", summary: "짧은 요약", date: "2026-12-01" }]);
  });

  it("피드 알아보기", () => {
    expect(looksLikeFeed("application/rss+xml", "")).toBe(true);
    expect(looksLikeFeed("text/html", RSS)).toBe(true);
    expect(looksLikeFeed("text/html", "<!doctype html><html></html>")).toBe(false);
  });

  it("엔티티 안 태그와 제어 문자도 걷는다", () => {
    expect(plainText("a &lt;img src=x&gt; b\u0007c")).toBe("a b c");
  });
});

describe("기사 목록 링크(키트 규칙)", () => {
  const html = `<html><body><nav><a href="/menu">메뉴입니다</a></nav>
    <a href="/article/2026120112345">첫 번째 기사 제목</a>
    <a href='https://n.example.com/view/99999?x=1#top'>다른 하위 도메인 기사</a>
    <a href="https://other.com/a/123456">바깥 사이트 기사</a>
    <a href="/article/2026120112345">첫 번째 기사 제목</a>
    <a href="/img/1234567.jpg">그림 파일 링크</a>
    <a href="/article/55555">더보기</a>
    <a href="javascript:void(0)">자바스크립트 링크</a>
    <a href="/a/77777">짧</a>
    <script>var s='<a href="/x/88888">대본 안 링크</a>'</script></body></html>`;

  it("같은 등록 도메인, 숫자 경로, 글 4자 이상, 중복·그림·잡음 링크 빼기", () => {
    expect(extractArticleLinks(html, "https://www.example.com/list").map((l) => [l.title, l.url])).toEqual([
      ["첫 번째 기사 제목", "https://www.example.com/article/2026120112345"],
      ["다른 하위 도메인 기사", "https://n.example.com/view/99999?x=1"],
    ]);
  });

  it("네이버 섹션 주소는 옛 목록 주소로", () => {
    expect(rewriteToScrapableListingUrl("https://news.naver.com/section/105")).toBe("https://news.naver.com/main/list.naver?mode=LSD&mid=sec&sid1=105");
    expect(rewriteToScrapableListingUrl("https://example.com/section/105")).toBe("https://example.com/section/105");
  });
});
