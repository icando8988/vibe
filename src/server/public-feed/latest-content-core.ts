/**
 * 최신콘텐츠 판정 — BE-LATEST-CONTENT-CONTRACT-20261211(Codex-master msg_54d6d076ff6e·msg_ca40fe7cb32e). 순수(읽기 주입), env·DB 없음.
 *
 * 입력: 채널마다 DB 함수 public.latest_content_candidates(p_channel, p_limit)가 돌려준 후보 행.
 *   DB가 이미 거른 것: 발행 상태(published)·주소 있음·발행 시각 있음·글 주인이 승인된 관리자·원문 보관 아님,
 *   허브 워드프레스 대상 제외(원격 글 상태를 기록하지 않음), 티스토리 인계·복사 기록만 있는 것 제외(허브 대상이 published여야 함).
 * 여기서 더 거르는 것(하나라도 아니면 제외 — fail closed):
 *   1. 주소: https, 계정·포트 없음, 채널 허용 호스트(워드프레스는 그 글을 올린 사이트 blog_ref의 호스트와 같음)
 *   2. 시각: 유효한 ISO, 2000년 이후, 현재 이하
 *   3. 공개 승인: 주입한 isApproved가 true. 주입하지 않으면 모두 제외(fail closed). 운영 진입점은 R4부터 늘 true(자동 노출,
 *      노출 중지는 DB가 상한 앞에서 거름 — migration 20261212100000)
 *   4. 같은 공개 주소는 한 번만(허브·키트 겹침)
 *   5. 채널마다 최신 LATEST_CONTENT_PER_CHANNEL개, 합친 목록은 자르지 않음(필터 결과 = 채널 count)
 * 채널 상태: 읽기 성공이면 ok(count = 그 채널의 공개 글 수, 0이면 빈 채널), 읽기 실패·형식 이상이면 error(다른 채널은 그대로).
 */
import { createHash } from "node:crypto";
import {
  LATEST_CONTENT_CHANNELS,
  LATEST_CONTENT_PER_CHANNEL,
  latestContentUnavailable,
  type LatestContentChannel,
  type LatestContentChannelState,
  type LatestContentData,
  type LatestContentPost,
} from "@/lib/content/latest-content";
import { plainExcerpt, publicTitle } from "./core";

/** 채널마다 DB에서 받는 후보 수(최신 발행순). */
export const LATEST_CONTENT_CHANNEL_FETCH = 30;
const MIN_INSTANT = Date.UTC(2000, 0, 1);

export type LatestContentCandidate = {
  source: "hub" | "kit";
  /** 원본 행 id(문자열). 공개되지 않고 승인 판정 키로만 쓴다 */
  ref: string;
  url: string;
  published_at: string;
  title: string | null;
  text: string | null;
  /** 워드프레스 키트만: 글을 올린 사이트 주소(blog_ref) */
  site: string | null;
};

export type ChannelRead = { rows: readonly unknown[] } | { error: true };

export type ApprovalKey = { channel: LatestContentChannel; source: "hub" | "kit"; ref: string };

export type LatestContentDeps = {
  /** null이면 읽기 키 없음(not_configured) */
  readChannel: ((channel: LatestContentChannel, limit: number) => Promise<ChannelRead>) | null;
  /** 공개 승인. 없으면 모두 비공개 */
  isApproved?: (key: ApprovalKey) => boolean | Promise<boolean>;
};

export type LatestContentExclusion =
  | "url_invalid"
  | "url_not_allowed"
  | "time_invalid_or_future"
  | "not_approved"
  | "duplicate_url";

export type LatestContentResult = LatestContentData & {
  /** 진단용(화면·로그에 그대로 내보내지 않는다) */
  excluded: Partial<Record<LatestContentChannel, Partial<Record<LatestContentExclusion, number>>>>;
};

class ShapeError extends Error {}
function need(ok: boolean): void {
  if (!ok) throw new ShapeError("shape");
}
const strOrNull = (v: unknown) => v === null || typeof v === "string";

export function parseCandidate(r: unknown): LatestContentCandidate {
  need(typeof r === "object" && r !== null && !Array.isArray(r));
  const o = r as Record<string, unknown>;
  need(o.source === "hub" || o.source === "kit");
  need(typeof o.ref === "string" && o.ref.length > 0 && o.ref.length <= 100);
  need(typeof o.url === "string" && typeof o.published_at === "string");
  need(strOrNull(o.title) && strOrNull(o.text) && (o.site === undefined || strOrNull(o.site)));
  return {
    source: o.source as "hub" | "kit",
    ref: o.ref as string,
    url: o.url as string,
    published_at: o.published_at as string,
    title: o.title as string | null,
    text: o.text as string | null,
    site: (o.site ?? null) as string | null,
  };
}

const HOSTS: Record<Exclude<LatestContentChannel, "tistory" | "wordpress">, readonly string[]> = {
  threads: ["threads.net", "www.threads.net", "threads.com", "www.threads.com"],
  instagram: ["instagram.com", "www.instagram.com"],
  naver_blog: ["blog.naver.com", "m.blog.naver.com"],
};
const TISTORY_HOST = /^(?!www\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.tistory\.com$/;

export function httpsUrl(raw: string): URL | null {
  if (raw.length > 2000 || /\s/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "") return null;
  return u;
}

/** 채널 허용 호스트. 워드프레스는 site(그 글을 올린 사이트)의 호스트와 같아야 한다. */
export function hostAllowed(channel: LatestContentChannel, u: URL, site: string | null): boolean {
  const h = u.hostname.toLowerCase();
  if (channel === "tistory") return TISTORY_HOST.test(h);
  if (channel === "wordpress") {
    const s = site === null ? null : httpsUrl(site);
    return s !== null && s.hostname.toLowerCase() === h;
  }
  return HOSTS[channel].includes(h);
}

/** 겹침 판단용 정규 주소: 호스트 소문자, 조각(#) 제거, 끝 빗금 하나 제거. */
export function normalizedUrl(u: URL): string {
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/$/, "") : u.pathname;
  return `https://${u.hostname.toLowerCase()}${path}${u.search}`;
}

export function latestContentId(channel: LatestContentChannel, normalized: string): string {
  return createHash("sha256").update(`latest-content:v1:${channel}:${normalized}`).digest("hex").slice(0, 24);
}

export function publishedAtOf(raw: string, now: Date): string | null {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)$/.test(raw)) return null;
  const t = Date.parse(raw.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  if (Number.isNaN(t) || t < MIN_INSTANT || t > now.getTime()) return null;
  return new Date(t).toISOString();
}

type Judged = LatestContentPost & { key: string };

async function judgeChannel(
  channel: LatestContentChannel,
  rows: readonly unknown[],
  deps: LatestContentDeps,
  now: Date,
  drop: (r: LatestContentExclusion) => void,
): Promise<Judged[]> {
  const parsed = rows.map(parseCandidate); // 형식 이상은 ShapeError → 이 채널 error
  const out: Judged[] = [];
  for (const c of parsed) {
    const u = httpsUrl(c.url);
    if (!u) { drop("url_invalid"); continue; }
    if (!hostAllowed(channel, u, c.site)) { drop("url_not_allowed"); continue; }
    const publishedAt = publishedAtOf(c.published_at, now);
    if (!publishedAt) { drop("time_invalid_or_future"); continue; }
    const ok = deps.isApproved ? (await deps.isApproved({ channel, source: c.source, ref: c.ref })) === true : false;
    if (!ok) { drop("not_approved"); continue; }
    const key = normalizedUrl(u);
    out.push({
      id: latestContentId(channel, key),
      channel,
      title: c.title === null ? null : publicTitle(c.title),
      summary: c.text === null ? null : plainExcerpt(c.text),
      url: u.href,
      publishedAt,
      key,
    });
  }
  return out;
}

const byLatest = (a: LatestContentPost, b: LatestContentPost) =>
  Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export async function loadLatestContent(deps: LatestContentDeps, now: Date = new Date()): Promise<LatestContentResult> {
  const read = deps.readChannel;
  if (!read) return { ...latestContentUnavailable("not_configured"), excluded: {} };

  const excluded: LatestContentResult["excluded"] = {};
  const channels = {} as Record<LatestContentChannel, LatestContentChannelState>;
  const all: Judged[] = [];

  await Promise.all(
    LATEST_CONTENT_CHANNELS.map(async (channel) => {
      const drop = (r: LatestContentExclusion) => {
        const m = (excluded[channel] ??= {});
        m[r] = (m[r] ?? 0) + 1;
      };
      try {
        const res = await read(channel, LATEST_CONTENT_CHANNEL_FETCH);
        if ("error" in res) throw new ShapeError("read");
        const judged = await judgeChannel(channel, res.rows, deps, now, drop);
        // 같은 채널 안 겹침: 최신 것 하나만
        judged.sort(byLatest);
        const seen = new Set<string>();
        const kept: Judged[] = [];
        for (const p of judged) {
          if (seen.has(p.key)) { drop("duplicate_url"); continue; }
          seen.add(p.key);
          if (kept.length < LATEST_CONTENT_PER_CHANNEL) kept.push(p);
        }
        channels[channel] = { state: "ok", count: kept.length };
        all.push(...kept);
      } catch {
        channels[channel] = { state: "error" };
      }
    }),
  );

  all.sort(byLatest);
  // 합친 목록은 자르지 않는다: 채널 필터가 posts만 걸러도 count와 맞게
  const posts: LatestContentPost[] = all.map((p) => ({
    id: p.id, channel: p.channel, title: p.title, summary: p.summary, url: p.url, publishedAt: p.publishedAt,
  }));
  const ordered = Object.fromEntries(LATEST_CONTENT_CHANNELS.map((c) => [c, channels[c]])) as Record<LatestContentChannel, LatestContentChannelState>;
  return { posts, channels: ordered, excluded };
}
