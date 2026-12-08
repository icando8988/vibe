import "server-only";
import { callPerplexityAgent } from "@/server/ai/perplexity-agent";
import * as cheerio from "cheerio";
import { safeFetch } from "@/server/kit-instagram/lib/cardnews/safeFetch";
import { ensureParagraphBreaks } from "./formatContent";
import { generateOperatorJson } from "./operatorJson";

export interface ThreadsCandidateDraft {
  title: string;
  content: string;
  keywords: string[];
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const FETCH_HTML_TIMEOUT_MS = 15_000;
export const FETCH_HTML_MAX_BYTES = 5 * 1024 * 1024;

/** 본문을 max바이트까지만 받고 나머지는 끊는다(넘으면 앞부분만 쓴다). */
export async function readCappedBytes(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    while (n < max) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, max - n);
      chunks.push(take);
      n += take.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/**
 * 응답 인코딩을 Content-Type 헤더(없으면 <meta charset>)로 감지해서 디코딩한다.
 * BE-KITS-COLLECTOR-SAFEFETCH(Claude-master msg_87e1b21d87c4): 공개 주소만 가져온다(safeFetch: 내부·사설 주소 차단,
 * DNS 결과 고정, 넘겨주기마다 다시 검사). 15초 제한은 본문 읽기까지, 본문은 앞 5MB만. 목록 페이지 속 링크도 이 함수를 지난다.
 */
export async function fetchHtml(url: string, timeoutMs = FETCH_HTML_TIMEOUT_MS): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  let buffer: Uint8Array;
  let contentType: string;
  try {
    const { response } = await safeFetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AIMaster-Threads/1.0)" },
      signal,
    });
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      throw new Error(`페이지를 가져오지 못했습니다. (${response.status})`);
    }
    contentType = response.headers.get("content-type") ?? "";
    buffer = await readCappedBytes(response, FETCH_HTML_MAX_BYTES);
  } catch (e) {
    if (signal.aborted) throw new Error("페이지를 가져오지 못했습니다. (시간 초과)");
    throw e;
  }
  let charset = contentType.match(/charset=([^;]+)/i)?.[1]?.trim().toLowerCase();
  if (!charset) {
    const head = new TextDecoder("utf-8").decode(buffer.slice(0, 2000));
    charset = head.match(/<meta[^>]+charset=["']?([a-zA-Z0-9-]+)/i)?.[1]?.toLowerCase();
  }
  try {
    return new TextDecoder(charset || "utf-8").decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

/**
 * 네이버 뉴스처럼 카테고리 페이지가 JS로 렌더링돼서 정적 HTML에 게시글 링크가
 * 없는 경우, 서버가 직접 목록을 렌더링해주는 구버전 URL로 우회한다.
 * 해당하지 않는 사이트는 원래 URL을 그대로 반환한다.
 */
export function rewriteToScrapableListingUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === "news.naver.com" || u.hostname === "n.news.naver.com") {
      const m = u.pathname.match(/^\/(?:breakingnews\/)?section\/(\d+)(?:\/(\d+))?$/);
      if (m) {
        const legacy = new URL("https://news.naver.com/main/list.naver");
        legacy.searchParams.set("mode", "LSD");
        legacy.searchParams.set("mid", "sec");
        legacy.searchParams.set("sid1", m[1]!);
        if (m[2]) legacy.searchParams.set("sid2", m[2]);
        return legacy.toString();
      }
    }
  } catch {
    // URL 파싱 실패 시 원본 그대로 진행
  }
  return rawUrl;
}

// 뉴스/블로그 사이트에서 흔히 쓰이는 본문 컨테이너들. 순서대로 시도해서
// 내비게이션/광고 등 잡음 없이 실제 기사 본문만 뽑아낸다.
const MAIN_CONTENT_SELECTORS = [
  "#dic_area", // 네이버 뉴스
  "#articeBody",
  "#article_body",
  '[itemprop="articleBody"]',
  "article",
  ".article-body",
  ".article_body",
  ".post-content",
  ".entry-content",
];

/** HTTP 방식: 주어진 URL의 페이지 본문 텍스트를 추출한다. */
export async function fetchUrlText(url: string, maxChars = 8000): Promise<string> {
  const html = await fetchHtml(url);
  const $ = cheerio.load(html);
  $("script, style, nav, header, footer, aside").remove();

  let text = "";
  for (const selector of MAIN_CONTENT_SELECTORS) {
    const el = $(selector).first();
    if (el.length && el.text().trim().length > 100) {
      text = el.text();
      break;
    }
  }
  if (!text) text = $("body").text();

  return text.replace(/\s+/g, " ").trim().slice(0, maxChars);
}

export interface ArticleLink {
  url: string;
  title: string;
}

const NON_ARTICLE_EXT = /\.(css|js|jpe?g|png|gif|svg|ico|webp|woff2?|mp4|pdf|zip)(\?|$)/i;

// 목록 페이지에 흔히 섞여 있는 필터/탭 링크(실제 게시글이 아님)를 걸러낸다.
const NON_ARTICLE_LINK_TEXT = /^(신문게재기사만|동영상기사|전체기사|더보기|이전|다음|맨위로)$/;

// 뉴스 사이트는 목록 페이지(news.naver.com)와 기사 페이지(n.news.naver.com)의
// 서브도메인이 다른 경우가 흔해서, 서브도메인이 아니라 등록 도메인 단위로 비교한다.
function registrableDomain(hostname: string): string {
  return hostname.split(".").slice(-2).join(".");
}

/**
 * 카테고리/목록 페이지(예: 네이버 뉴스 섹션)의 HTML에서 개별 게시글로 보이는
 * 링크를 뽑아낸다. 기사 URL은 대체로 경로에 긴 숫자(기사 ID)를 포함한다는
 * 점을 휴리스틱으로 사용한다 — 완벽하진 않지만 뉴스/블로그형 목록 페이지에는 대체로 잘 맞는다.
 */
export function extractArticleLinks(html: string, pageUrl: string, maxLinks = 30): ArticleLink[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }

  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const results: ArticleLink[] = [];

  $("a[href]").each((_, el) => {
    if (results.length >= maxLinks) return;
    const rawHref = $(el).attr("href");
    if (!rawHref || rawHref.startsWith("javascript:") || rawHref.startsWith("mailto:") || rawHref.startsWith("#")) {
      return;
    }

    let absolute: string;
    try {
      absolute = new URL(rawHref, pageUrl).toString();
    } catch {
      return;
    }
    if (absolute === pageUrl || seen.has(absolute)) return;

    let u: URL;
    try {
      u = new URL(absolute);
    } catch {
      return;
    }
    if (registrableDomain(u.hostname) !== registrableDomain(base.hostname)) return;
    if (NON_ARTICLE_EXT.test(u.pathname)) return;
    if (!/\d{5,}/.test(u.pathname)) return;

    const linkText = $(el).text().replace(/\s+/g, " ").trim();
    if (linkText.length < 4 || NON_ARTICLE_LINK_TEXT.test(linkText)) return;

    seen.add(absolute);
    results.push({ url: absolute, title: linkText.slice(0, 200) });
  });

  return results;
}

export function pickRandom<T>(items: T[], count: number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const current = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = current;
  }
  return arr.slice(0, count);
}

/** 카테고리/목록 페이지의 HTML을 가져온다 (링크 추출용, 텍스트 추출과 별도). */
export async function fetchHtmlForLinks(url: string): Promise<string> {
  return fetchHtml(url);
}

export interface RssItemSummary {
  title: string;
  link: string;
  text: string;
  isoDate?: string;
}

export interface NewsblurFeedSummary {
  id: string;
  title: string;
  link: string;
}

const NEWSBLUR_BASE = "https://www.newsblur.com";
export const COLLECT_FETCH_TIMEOUT_MS = 20_000;

/**
 * 수집용 고정 주소 요청(NewsBlur)의 시간 제한(BE-COLLECT-FIXED-FETCH-TIMEOUT, Claude-master msg_82ea8650144f).
 * 신호는 응답 본문 읽기(json)까지 이어지고, 시간이 넘으면 영어 오류 대신 한국어 문구를 던진다.
 */
async function withCollectTimeout<T>(timeoutMessage: string, ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(ms);
  try {
    return await run(signal);
  } catch (e) {
    if (signal.aborted) throw new Error(timeoutMessage);
    throw e;
  }
}

/** NewsBlur 방식: 아이디/비밀번호로 로그인해서 세션 쿠키를 발급받는다. */
export async function newsblurLogin(username: string, password: string, timeoutMs = COLLECT_FETCH_TIMEOUT_MS): Promise<string> {
  return withCollectTimeout("NewsBlur 로그인에 실패했습니다. (시간 초과)", timeoutMs, (signal) => newsblurLoginWith(username, password, signal));
}

async function newsblurLoginWith(username: string, password: string, signal: AbortSignal): Promise<string> {
  const body = new URLSearchParams({ username, password });
  const response = await fetch(`${NEWSBLUR_BASE}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal,
  });

  const setCookie = response.headers.get("set-cookie");
  if (!response.ok || !setCookie) {
    throw new Error(`NewsBlur 로그인에 실패했습니다. (${response.status}) 아이디/비밀번호를 확인해주세요.`);
  }

  const sessionMatch = setCookie.match(/newsblur_sessionid=[^;]+/);
  if (!sessionMatch) {
    throw new Error("NewsBlur 로그인 응답에서 세션 쿠키를 찾지 못했습니다.");
  }
  return sessionMatch[0];
}

/** 로그인한 사용자가 NewsBlur에서 구독 중인 피드 목록을 가져온다. */
export async function fetchNewsblurFeeds(sessionCookie: string, timeoutMs = COLLECT_FETCH_TIMEOUT_MS): Promise<NewsblurFeedSummary[]> {
  return withCollectTimeout("NewsBlur 구독 피드 목록을 가져오지 못했습니다. (시간 초과)", timeoutMs, (signal) => fetchNewsblurFeedsWith(sessionCookie, signal));
}

async function fetchNewsblurFeedsWith(sessionCookie: string, signal: AbortSignal): Promise<NewsblurFeedSummary[]> {
  const response = await fetch(`${NEWSBLUR_BASE}/reader/feeds`, {
    headers: { Cookie: sessionCookie },
    signal,
  });
  if (!response.ok) {
    throw new Error(`NewsBlur 구독 피드 목록을 가져오지 못했습니다. (${response.status})`);
  }
  const data = (await response.json()) as {
    feeds?: Record<string, { id?: number | string; feed_title?: string; feed_link?: string; feed_address?: string }>;
  };

  return Object.values(data.feeds ?? {}).map((f) => ({
    id: String(f.id ?? ""),
    title: f.feed_title ?? "(제목 없음)",
    link: f.feed_link || f.feed_address || "",
  }));
}

/** 선택한 피드의 최근 글을 가져온다. */
export async function fetchNewsblurStories(
  sessionCookie: string,
  feedId: string,
  maxItems = 5,
  timeoutMs = COLLECT_FETCH_TIMEOUT_MS,
): Promise<RssItemSummary[]> {
  return withCollectTimeout("NewsBlur 피드 글 목록을 가져오지 못했습니다. (시간 초과)", timeoutMs, (signal) => fetchNewsblurStoriesWith(sessionCookie, feedId, maxItems, signal));
}

async function fetchNewsblurStoriesWith(sessionCookie: string, feedId: string, maxItems: number, signal: AbortSignal): Promise<RssItemSummary[]> {
  const response = await fetch(`${NEWSBLUR_BASE}/reader/feed/${feedId}`, {
    headers: { Cookie: sessionCookie },
    signal,
  });
  if (!response.ok) {
    throw new Error(`NewsBlur 피드 글 목록을 가져오지 못했습니다. (${response.status})`);
  }
  const data = (await response.json()) as {
    stories?: {
      story_title?: string;
      story_permalink?: string;
      story_content?: string;
      story_date?: string;
    }[];
  };

  return (data.stories ?? []).slice(0, maxItems).map((s) => ({
    title: s.story_title ?? "(제목 없음)",
    link: s.story_permalink ?? "",
    text: stripHtml(s.story_content ?? s.story_title ?? "").slice(0, 2000),
    isoDate: s.story_date,
  }));
}

const PERPLEXITY_SYSTEM_PROMPT = `당신은 최근 72시간 이내 한국어권에서 화제가 되고 있는 이슈를 찾는 리서처입니다.
주어진 주제와 관련해서 현재 가장 주목받고 있는 앵글(관점)을 최대 5개 찾아서, 각각에 대해
- 핵심 이슈 요약
- 출처(가능하면 URL)
- 왜 지금 화제인지
를 정리해서 알려주세요. 확인되지 않은 내용을 지어내지 마세요.`;

/** 퍼플렉시티 방식: 주어진 시드 주제로 현재 트렌딩 앵글을 검색한다. */
export async function searchPerplexityTrending(topic: string, apiKey: string): Promise<string> {
  if (!apiKey) {
    throw new Error("Perplexity API 키가 없습니다. 설정 > API 키 설정에서 본인의 Perplexity API 키를 등록해주세요.");
  }

  return callPerplexityAgent({ apiKey, instructions: PERPLEXITY_SYSTEM_PROMPT, input: `주제: ${topic}` });
}

const STRUCTURE_SYSTEM_PROMPT = `너는 세계에서 가장 유능한 Threads 콘텐츠 전문가야. 너의 개인적인 답변은 하지 마.
주어진 원본 자료(뉴스 본문, RSS 피드 항목, 리서치 결과 등)를 바탕으로 실제로 존재하는 사실만
사용해서, Threads에 바로 게시해도 될 만큼 완성도 있는 게시글 후보를 만드세요. 절대 지어내지 마세요.

각 후보는 아래 규칙을 반드시 지켜서 작성하세요 (요약문이 아니라 실제 게시글입니다):
1. title(제목)은 10자 이내로 작성하고, 앞에 어울리는 이모티콘을 붙이세요
2. content(본문)는 공백 포함 450자를 절대 넘기지 말되, 여유를 두지 말고 최대한 가깝게 내용을 충실히 채우세요 (100~200자처럼 짧게 끝내지 마세요)
3. 1~2문장마다 문단을 끊고, 문단과 문단 사이에는 반드시 줄바꿈을 두 번(JSON 문자열 안에서 \n\n) 넣어서 시각적으로 나누어 주세요. 하나의 긴 문단으로 이어 쓰지 마세요. 간결하게 핵심 정보만 담고, 불필요한 설명은 하지 마세요
4. 무조건 반말로만 작성하세요. 존댓말(-습니다/-해요/-세요 등)은 절대 쓰지 마세요
5. keywords에 담을 단어는 본문에도 자연스럽게 녹여 넣으세요 (해시태그 나열 금지)

각 후보는 다음 형식의 JSON 객체입니다:
{
  "title": "위 규칙을 지킨 제목 (이모티콘 포함, 10자 이내)",
  "content": "위 규칙을 지킨 Threads 게시글 본문 (450자 이내)",
  "keywords": ["키워드1", "키워드2", "키워드3"]
}

최종 출력은 반드시 아래 형식의 JSON만 출력하세요. 다른 설명은 절대 추가하지 마세요.
{"candidates": [ ...위 형식의 객체들... ]}`;

export async function structureThreadsCandidates(params: {
  actorId: string;
  rawText: string;
  maxItems: number;
}): Promise<ThreadsCandidateDraft[]> {
  const { actorId, rawText, maxItems } = params;
  const count = Math.min(Math.max(Math.floor(maxItems), 1), 10);
  const parsed = await generateOperatorJson(
    actorId,
    STRUCTURE_SYSTEM_PROMPT,
    `아래 원본 자료로 Threads 게시글 주제 후보를 최대 ${count}개 만들어줘.\n\n${rawText.slice(0, 30_000)}`,
    4000,
  );

  const candidates = (Array.isArray(parsed.candidates) ? parsed.candidates : [])
    .filter((candidate): candidate is Record<string, unknown> => Boolean(candidate && typeof candidate === "object" && !Array.isArray(candidate)))
    .filter((candidate) => typeof candidate.title === "string" && typeof candidate.content === "string" && candidate.title.trim() && candidate.content.trim())
    .map((candidate) => {
      // JSON 모드에서는 모델이 지시(1~2문장마다 줄바꿈)를 무시하고 컴팩트한
      // 한 줄 문자열로 content를 채우는 경우가 잦아 코드에서 한 번 더 보정한다.
      const content = ensureParagraphBreaks(candidate.content as string);
      return {
        title: (candidate.title as string).trim().slice(0, 80),
        content: content.length > 450 ? content.slice(0, 450).trim() : content,
        keywords: Array.isArray(candidate.keywords) ? candidate.keywords.filter((word): word is string => typeof word === "string").map((word) => word.trim()).filter(Boolean).slice(0, 10) : [],
      };
    });
  if (candidates.length === 0) {
    throw new Error("생성된 게시글 주제 후보가 없습니다.");
  }
  return candidates.slice(0, count);
}
