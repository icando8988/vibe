/**
 * 홈 "최신 이야기" 1단계 판정 — HOME-06-LATEST-STORIES-PHASE1-20261128. 순수(저장소 주입), env·네트워크·DB 없음.
 * 계약: handoff/workspace/.ai/results/HOME-06-LATEST-STORIES-CONTRACT-20261128-CC-BACKEND-01.md §2·§6(채택).
 *
 * 1단계 범위:
 *   - 사이트 안 이야기(기존 공개 저장소 listPublished)만 항목으로 넣는다. 최대 3개, 결정적 순서.
 *   - 블로그는 항상 not_configured, blogProfileUrl은 항상 null. 블로그 항목을 받는 입력 자체가 없다(외부 출처를 켤 길 없음).
 *   - 이야기 읽기 실패는 stories: "error"로 블로그 상태와 따로 알린다.
 *   - 네이버 글 주소 정규화는 격리된 순수 함수만 둔다(호출하는 로더 없음 — 2단계에서 승인된 블로그 id와 함께 쓴다).
 * 날짜: 명시적 시간대가 있는 문자열만 받고 전체 UTC ISO(toISOString)로 바꾼다. 날짜만 자르지 않는다.
 *   KST 표시는 화면 몫이다(예: 2026-11-29T00:30:00+09:00 → 2026-11-28T15:30:00.000Z → 화면 "11월 29일 00:30").
 */
import { createHash } from "node:crypto";
import type { PublicStorySummary } from "@/lib/content/types";
import { isValidSlug } from "@/lib/content/visibility";
import { safeReturnTo } from "@/lib/domain/input";
import { publicTitle } from "./core";

export const LATEST_STORIES_LIMIT = 3;
/** 제목 최대 길이(코드포인트). 넘으면 199자 + "…". */
export const LATEST_TITLE_MAX = 200;
/** 이보다 이른 시각은 형식 이상으로 본다. */
export const LATEST_MIN_INSTANT = Date.UTC(2000, 0, 1);

export type LatestStorySource = "naver_blog" | "site_story";

export type LatestStory = {
  /** 공개 불투명 id: sha256("latest-story:v1:<source>:<정규 주소>") 앞 24 hex */
  id: string;
  source: LatestStorySource;
  title: string;
  /** naver_blog: https://blog.naver.com/<id>/<logNo>, site_story: /stories/<slug> */
  url: string;
  /** UTC ISO-8601 전체 시각 */
  publishedAt: string;
};

export type BlogFeedState =
  | { kind: "not_configured" }
  | { kind: "ok"; fetchedAt: string; hasPosts: boolean }
  | { kind: "stale"; fetchedAt: string; hasPosts: boolean }
  | { kind: "error" };

export type LatestStoriesData = {
  items: readonly LatestStory[];
  blog: BlogFeedState;
  blogProfileUrl: string | null;
  stories: "ok" | "error";
  hasPublishedStories: boolean;
};

/** 1단계 로더가 쓰는 저장소 면(기존 StoryRepository.listPublished와 같은 모양). */
export type LatestStoriesDeps = {
  listPublished(now: Date): Promise<readonly PublicStorySummary[]>;
};

// ── 날짜 ────────────────────────────────────────────────────────────────────

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;
const RFC822_RE =
  /^(?:(?:mon|tue|wed|thu|fri|sat|sun), )?(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec) (\d{4}) (\d{2}):(\d{2})(?::(\d{2}))? (gmt|ut|utc|z|[+-]\d{4})$/;

function offsetMinutes(tz: string): number | null {
  const t = tz.toLowerCase();
  if (t === "z" || t === "gmt" || t === "ut" || t === "utc") return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[2]);
  const mi = Number(m[3]);
  if (h > 14 || mi > 59) return null;
  return (m[1] === "-" ? -1 : 1) * (h * 60 + mi);
}

function fromParts(y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number, tz: string): number | null {
  const off = offsetMinutes(tz);
  if (off === null || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null;
  const local = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  const check = new Date(local);
  // 2월 30일처럼 넘어가는 날짜를 거절(구성 요소가 그대로 돌아와야 한다)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return local - off * 60_000;
}

/**
 * 명시적 시간대가 있는 시각 문자열 → UTC ISO. 받는 형식은 둘뿐이다.
 *   - ISO 8601: YYYY-MM-DDTHH:mm[:ss[.frac]](Z|±HH:MM)
 *   - RFC 822(RSS pubDate): [Dow, ]D Mon YYYY HH:mm[:ss] (GMT|UT|UTC|Z|±HHMM)
 * 시간대 없음·"KST" 같은 글자 표기·날짜만·범위 밖·2000년 이전·now보다 뒤면 null.
 */
export function toUtcInstant(raw: unknown, now: Date): string | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  const s = raw.trim();
  let t: number | null = null;
  const iso = ISO_RE.exec(s);
  if (iso) {
    const frac = (iso[7] ?? "").padEnd(3, "0").slice(0, 3);
    t = fromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]), Number(iso[4]), Number(iso[5]), Number(iso[6] ?? "0"), Number(frac), iso[8] as string);
  } else {
    const r = RFC822_RE.exec(s.toLowerCase());
    if (r) {
      const mo = MONTHS.indexOf(r[2] as (typeof MONTHS)[number]) + 1;
      t = fromParts(Number(r[3]), mo, Number(r[1]), Number(r[4]), Number(r[5]), Number(r[6] ?? "0"), 0, r[7] as string);
    }
  }
  if (t === null || !Number.isFinite(t) || t < LATEST_MIN_INSTANT || t > now.getTime()) return null;
  return new Date(t).toISOString();
}

// ── 네이버 글 주소(격리, 1단계 로더는 호출하지 않음) ───────────────────────

const NAVER_BLOG_ID_RE = /^[a-z0-9][a-z0-9_-]{0,49}$/;
const NAVER_HOSTS = new Set(["blog.naver.com", "m.blog.naver.com"]);
const LOG_NO_RE = /^[1-9]\d{0,19}$/;
// URL 파서가 지워 버리는 탭·줄바꿈과 공백·제어문자는 파싱 전에 거절한다.
const RAW_FORBIDDEN = /[\s\u0000-\u001f\u007f-\u009f]/;

/**
 * 네이버 블로그 글 주소 → 정규형 `https://blog.naver.com/<blogId>/<logNo>`. 아니면 null.
 * - https만, 사용자 정보 없음, 포트는 없거나 443, 호스트는 blog.naver.com·m.blog.naver.com만(끝 점·하위 도메인 거절)
 * - 경로: /<blogId>/<logNo>[/] 또는 /PostView.naver|/PostView.nhn ?blogId=<blogId>&logNo=<logNo>(각 1개)
 * - blogId는 허용 id와 정확히 같아야 한다(대소문자 그대로). 쿼리(추적용 포함)·조각은 버린다.
 * - allowedBlogId가 형식에 맞지 않으면 어떤 주소도 통과시키지 않는다.
 */
export function normalizeNaverPostUrl(raw: unknown, allowedBlogId: string): string | null {
  if (!NAVER_BLOG_ID_RE.test(allowedBlogId)) return null;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048 || RAW_FORBIDDEN.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "") return null;
  if (!NAVER_HOSTS.has(u.hostname)) return null;
  let blogId: string | null = null;
  let logNo: string | null = null;
  const direct = /^\/([^/]+)\/([^/]+)\/?$/.exec(u.pathname);
  if (u.pathname === "/PostView.naver" || u.pathname === "/PostView.nhn") {
    const ids = u.searchParams.getAll("blogId");
    const nos = u.searchParams.getAll("logNo");
    if (ids.length === 1 && nos.length === 1) [blogId, logNo] = [ids[0] as string, nos[0] as string];
  } else if (direct) {
    [blogId, logNo] = [direct[1] as string, direct[2] as string];
  }
  if (blogId !== allowedBlogId || logNo === null || !LOG_NO_RE.test(logNo)) return null;
  return `https://blog.naver.com/${allowedBlogId}/${logNo}`;
}

/** 입력 순서를 지키며 정규형으로 바꾸고, 같은 정규형은 처음 나온 것만 남긴다. 통과하지 못한 값은 뺀다. */
export function dedupeNaverPostUrls(raws: readonly unknown[], allowedBlogId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of raws) {
    const c = normalizeNaverPostUrl(r, allowedBlogId);
    if (c !== null && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

// ── 항목·로더 ───────────────────────────────────────────────────────────────

export function latestStoryId(source: LatestStorySource, canonical: string): string {
  return createHash("sha256").update(`latest-story:v1:${source}:${canonical}`).digest("hex").slice(0, 24);
}

function boundedTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = publicTitle(raw);
  if (!t) return null;
  const chars = Array.from(t);
  return chars.length <= LATEST_TITLE_MAX ? t : `${chars.slice(0, LATEST_TITLE_MAX - 1).join("").trimEnd()}…`;
}

/** 공개 이야기 요약 → 항목. slug·경로·제목·시각 중 하나라도 맞지 않으면 null. */
export function siteStoryItem(s: PublicStorySummary, now: Date): LatestStory | null {
  if (!s || !isValidSlug(s.slug)) return null;
  const url = `/stories/${s.slug}`;
  if (safeReturnTo(url, "") !== url) return null;
  const title = boundedTitle(s.title);
  const publishedAt = toUtcInstant(s.publishedAt, now);
  if (!title || !publishedAt) return null;
  return { id: latestStoryId("site_story", url), source: "site_story", title, url, publishedAt };
}

const SOURCE_RANK: Record<LatestStorySource, number> = { site_story: 0, naver_blog: 1 };

/** publishedAt 내림차순 → site_story 먼저 → id 오름차순. id 중복은 앞의 것만. */
export function orderLatest(items: readonly LatestStory[], limit = LATEST_STORIES_LIMIT): LatestStory[] {
  const sorted = [...items].sort(
    (a, b) =>
      Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
      SOURCE_RANK[a.source] - SOURCE_RANK[b.source] ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const seen = new Set<string>();
  const out: LatestStory[] = [];
  for (const it of sorted) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

export async function loadLatestStories(deps: LatestStoriesDeps, now: Date = new Date()): Promise<LatestStoriesData> {
  const base = { blog: { kind: "not_configured" } as const, blogProfileUrl: null };
  let list: readonly PublicStorySummary[];
  try {
    const r = await deps.listPublished(now);
    if (!Array.isArray(r)) throw new Error("shape");
    list = r;
  } catch {
    return { ...base, items: [], stories: "error", hasPublishedStories: false };
  }
  const eligible = list.map((s) => siteStoryItem(s, now)).filter((x): x is LatestStory => x !== null);
  return { ...base, items: orderLatest(eligible), stories: "ok", hasPublishedStories: eligible.length > 0 };
}
