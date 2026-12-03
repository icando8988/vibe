/**
 * 쓰레드 자동화 T1 — 글감 수집과 상태(의존성 주입, 시험 대상). 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 3·4절.
 * 순서: 관리자 확인 → 입력 검사 → 주소 1차 검사 → 공개 주소 읽기 → 해석 → 기존 글감 후보 만들기 함수(후보마다 1번, DB가 관리자·중복을 다시 검사).
 * 가져온 원문은 저장하지 않는다(제목, 짧은 요약, 출처 주소, 출처 이름, 날짜만).
 */
import { parseOptionalHttpsUrl } from "../../validation";
import type { ActorResult } from "../../actor-core";
import type { RpcClient } from "../../write-runner";
import { TOPIC_LIMITS, type TopicCandidateDto, type TopicListOutcome } from "../../topics/types";
import type { ConnectionListOutcome } from "../../connections/service";
import { GENERATION_ENV } from "../../generation/config";
import { extractArticleLinks, looksLikeFeed, parseFeed, rewriteToScrapableListingUrl, type FeedItem } from "./feed";
import { checkPublicUrl, type PublicFetchOutcome } from "./safe-fetch";

export const COLLECT_NOTICES = ["collect_done", "collect_invalid", "collect_blocked", "collect_fetch_failed", "collect_empty", "collect_denied", "collect_failed"] as const;
export type CollectNotice = (typeof COLLECT_NOTICES)[number];
export type CollectResult = { notice: CollectNotice; created: number; duplicates: number };
export const COLLECT_LIMITS = Object.freeze({ countMin: 1, countMax: 10, countDefault: 5, summaryMax: 1000, recentMax: 20 });

export type CollectDeps = {
  resolveActor: () => Promise<ActorResult>;
  getClient: () => RpcClient | null;
  fetchPublic: (url: string) => Promise<PublicFetchOutcome>;
};
type Form = { get(name: string): unknown };

const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const clip = (s: string, max: number) => [...s].slice(0, max).join("").trim();
const result = (notice: CollectNotice, created = 0, duplicates = 0): CollectResult => ({ notice, created, duplicates });

function parseCount(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return COLLECT_LIMITS.countDefault;
  if (typeof v !== "string" || !/^\d{1,2}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n >= COLLECT_LIMITS.countMin && n <= COLLECT_LIMITS.countMax ? n : null;
}

function parseCategory(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false };
  const t = v.trim();
  if (t === "") return { ok: true, value: null };
  return [...t].length <= TOPIC_LIMITS.categoryMax && !CONTROL_RE.test(t) ? { ok: true, value: t } : { ok: false };
}

function errCode(e: unknown): string | null {
  return e && typeof e === "object" && "code" in e && typeof (e as { code: unknown }).code === "string" ? (e as { code: string }).code : null;
}

export async function collectTopics(deps: CollectDeps, form: Form): Promise<CollectResult> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return result("collect_denied");

  const sourceType = form.get("sourceType");
  if (sourceType !== "url" && sourceType !== "rss") return result("collect_invalid");
  const url = parseOptionalHttpsUrl(form.get("sourceUrl"));
  if (!url.ok || url.value === null) return result("collect_invalid");
  const count = parseCount(form.get("count"));
  const category = parseCategory(form.get("category"));
  if (count === null || !category.ok) return result("collect_invalid");
  if (!checkPublicUrl(url.value)) return result("collect_blocked");

  const client = deps.getClient();
  if (!client) return result("collect_failed");

  const target = sourceType === "url" ? rewriteToScrapableListingUrl(url.value) : url.value;
  const fetched = await deps.fetchPublic(target);
  if (!fetched.ok) return result(fetched.reason === "blocked" ? "collect_blocked" : "collect_fetch_failed");

  const isFeed = looksLikeFeed(fetched.contentType, fetched.body);
  if (sourceType === "rss" && !isFeed) return result("collect_empty");
  const items: FeedItem[] = isFeed ? parseFeed(fetched.body, fetched.finalUrl) : extractArticleLinks(fetched.body, fetched.finalUrl);

  const sourceName = clip(new URL(url.value).hostname, TOPIC_LIMITS.sourceNameMax);
  const picked: FeedItem[] = [];
  for (const it of items) {
    if (picked.length >= count) break;
    const itemUrl = parseOptionalHttpsUrl(it.url);
    if (!itemUrl.ok || itemUrl.value === null || itemUrl.value.length > TOPIC_LIMITS.urlMax) continue;
    const title = clip(it.title, TOPIC_LIMITS.titleMax);
    if (!title) continue;
    picked.push({ ...it, title, url: itemUrl.value, summary: clip(it.summary, COLLECT_LIMITS.summaryMax) });
  }
  if (picked.length === 0) return result("collect_empty");

  let created = 0;
  let duplicates = 0;
  let failed = 0;
  for (const it of picked) {
    let res: { data: unknown; error: unknown };
    try {
      res = await client.rpc("distribution_create_topic_candidate", {
        p_actor_id: actor.actorId,
        p_title: it.title,
        p_memo: it.summary,
        p_source_url: it.url,
        p_source_name: sourceName,
        p_category: category.value,
        p_source_date: it.date,
      });
    } catch {
      failed++;
      continue;
    }
    if (res.error) {
      if (errCode(res.error) === "42501") return result("collect_denied", created, duplicates);
      failed++;
      continue;
    }
    const d = res.data && typeof res.data === "object" ? (res.data as Record<string, unknown>) : null;
    if (d?.created === true) created++;
    else if (d?.created === false) duplicates++;
    else failed++;
  }
  if (created + duplicates === 0 && failed > 0) return result("collect_failed");
  return result("collect_done", created, duplicates);
}

// ---------------------------------------------------------------- 화면 상태
export type ThreadsAutomationStatus =
  | {
      status: "ok";
      readiness: { openaiKey: boolean; generationEnabled: boolean; threadsConnected: boolean };
      recent: TopicCandidateDto[];
    }
  | { status: "denied" | "error" };

export type StatusDeps = {
  resolveActor: () => Promise<ActorResult>;
  readEnv: () => Promise<Readonly<Record<string, string | undefined>>>;
  generationFlag: () => string | undefined;
  listConnections: () => Promise<ConnectionListOutcome>;
  listTopics: () => Promise<TopicListOutcome>;
};

export async function getThreadsAutomationStatus(deps: StatusDeps): Promise<ThreadsAutomationStatus> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  try {
    const [env, conns, topics] = await Promise.all([deps.readEnv(), deps.listConnections(), deps.listTopics()]);
    if (topics.status === "denied" || conns.status === "denied") return { status: "denied" };
    const key = env[GENERATION_ENV.apiKey];
    const threadsConnected = conns.status === "ok" && conns.connections.some((c) => c.channel === "threads" && c.status === "connected" && !c.expired);
    const recent = topics.status === "ok" ? topics.data.filter((t) => t.sourceUrl !== null && t.sourceName !== null).slice(0, COLLECT_LIMITS.recentMax) : [];
    return {
      status: "ok",
      readiness: { openaiKey: typeof key === "string" && key.length > 0, generationEnabled: deps.generationFlag() === "true", threadsConnected },
      recent,
    };
  } catch {
    return { status: "error" };
  }
}
