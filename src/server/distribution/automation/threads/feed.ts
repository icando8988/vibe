/**
 * 글감 원천 해석(네트워크 없음). RSS·Atom 항목과 기사 목록 페이지 링크를 뽑는다.
 * 기사 링크 규칙과 네이버 목록 주소 바꾸기는 쓰레드 자동화 키트(© BUYLIFE, 같은 폴더 NOTICE) collector에서 옮겼다.
 * 키트는 cheerio를 썼지만 사이트는 의존성을 늘리지 않으려고 같은 규칙을 정규식으로 옮겼다.
 */
export type FeedItem = { title: string; url: string; summary: string; date: string | null };

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}

/** 태그·스크립트·CDATA를 걷어 낸 한 줄 글(제어 문자 없음). */
export function plainText(s: string): string {
  return decodeEntities(
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/<[^>]+>/g, " ") // 풀린 엔티티 안의 태그
    .replace(/[\u0000-\u001f\u007f\u00a0\u200b]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? (m[1] ?? "") : null;
}

function toDate(raw: string | null): string | null {
  if (!raw) return null;
  const d = new Date(plainText(raw));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function looksLikeFeed(contentType: string, body: string): boolean {
  if (/(rss|atom)\+xml|\/xml\b/i.test(contentType)) return true;
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<(rss|feed|rdf:RDF)\b/i.test(body);
}

/** RSS 2.0(item)·RDF·Atom(entry) 항목. 주소가 없거나 제목이 없는 항목은 뺀다. */
export function parseFeed(xml: string, baseUrl: string): FeedItem[] {
  const out: FeedItem[] = [];
  const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) ?? [];
  for (const b of blocks) {
    const title = plainText(tag(b, "title") ?? "");
    let link = plainText(tag(b, "link") ?? "");
    if (!link) {
      const alt = /<link\b[^>]*rel=["']alternate["'][^>]*>/i.exec(b)?.[0] ?? /<link\b[^>]*>/i.exec(b)?.[0] ?? "";
      link = decodeEntities(/href=["']([^"']+)["']/i.exec(alt)?.[1] ?? "");
    }
    if (!link) link = plainText(tag(b, "guid") ?? "");
    let url: string;
    try {
      url = new URL(link.trim(), baseUrl).toString();
    } catch {
      continue;
    }
    if (!title) continue;
    const summary = plainText(tag(b, "description") ?? tag(b, "summary") ?? tag(b, "content") ?? "");
    const date = toDate(tag(b, "pubDate") ?? tag(b, "published") ?? tag(b, "updated") ?? tag(b, "dc:date"));
    out.push({ title, url, summary, date });
  }
  return out;
}

/** 네이버 뉴스 섹션처럼 목록이 JS로 그려지는 주소를 서버가 그려 주는 옛 목록 주소로 바꾼다(키트 규칙). */
export function rewriteToScrapableListingUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === "news.naver.com" || u.hostname === "n.news.naver.com") {
      const m = u.pathname.match(/^\/(?:breakingnews\/)?section\/(\d+)(?:\/(\d+))?$/);
      if (m) {
        const legacy = new URL("https://news.naver.com/main/list.naver");
        legacy.searchParams.set("mode", "LSD");
        legacy.searchParams.set("mid", "sec");
        legacy.searchParams.set("sid1", m[1] ?? "");
        if (m[2]) legacy.searchParams.set("sid2", m[2]);
        return legacy.toString();
      }
    }
  } catch {
    // 주소 해석 실패면 원래 주소
  }
  return rawUrl;
}

const NON_ARTICLE_EXT = /\.(css|js|jpe?g|png|gif|svg|ico|webp|woff2?|mp4|pdf|zip)(\?|$)/i;
const NON_ARTICLE_LINK_TEXT = /^(신문게재기사만|동영상기사|전체기사|더보기|이전|다음|맨위로)$/;
const registrableDomain = (h: string) => h.split(".").slice(-2).join(".");

/** 목록 페이지의 기사 링크(같은 등록 도메인, 경로에 5자리 이상 숫자, 링크 글 4자 이상). 키트 규칙. */
export function extractArticleLinks(html: string, pageUrl: string, maxLinks = 30): FeedItem[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (let m = re.exec(body); m && out.length < maxLinks; m = re.exec(body)) {
    const href = decodeEntities(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1] ?? "")?.slice(1).find((x) => x !== undefined) ?? "").trim();
    if (!href || /^(javascript|mailto|data):/i.test(href) || href.startsWith("#")) continue;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      continue;
    }
    u.hash = "";
    const abs = u.toString();
    if (abs === base.toString() || seen.has(abs)) continue;
    if (registrableDomain(u.hostname) !== registrableDomain(base.hostname)) continue;
    if (NON_ARTICLE_EXT.test(u.pathname) || !/\d{5,}/.test(u.pathname)) continue;
    const text = plainText(m[2] ?? "");
    if (text.length < 4 || NON_ARTICLE_LINK_TEXT.test(text)) continue;
    seen.add(abs);
    out.push({ title: text.slice(0, 200), url: abs, summary: "", date: null });
  }
  return out;
}
