/**
 * 최신콘텐츠 노출 관리 — 실행(의존성 주입, 시험에서 바로 부른다). 실제 연결은 admin.ts(server-only).
 * - 목록: 채널마다 public.latest_content_admin_list를 부른다(관리자 쿠키 client, DB가 승인 관리자를 다시 확인).
 *   항목은 공개 판정과 같은 주소 판정(https·채널 호스트)을 거친다. 수(shown·hidden)는 DB 자격 기준 채널 전체 수.
 * - 변경: public.latest_content_admin_set_hidden. 성공·실패 모두 안내 코드로 돌려준다(입력 원문은 담지 않는다).
 */
import { LATEST_CONTENT_CHANNELS, type LatestContentChannel } from "@/lib/content/latest-content";
import { hostAllowed, httpsUrl, parseCandidate, publishedAtOf } from "@/server/public-feed/latest-content-core";
import { plainExcerpt, publicTitle } from "@/server/public-feed/core";
import {
  LATEST_CONTENT_ADMIN_HIDDEN_PAGE_SIZE,
  LATEST_CONTENT_ADMIN_RPC,
  latestContentAdminKey,
  latestContentAdminMode,
  latestContentNoticeOfDbError,
  type LatestContentAdminChannelState,
  type LatestContentAdminItem,
  type LatestContentAdminOptions,
  type LatestContentAdminResult,
  type LatestContentVisibilityState,
  type ParsedLatestContentVisibilityForm,
} from "./admin-core";

export type LatestContentAdminRpcClient = {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};
export type LatestContentAdminCheck = { ok: true } | { ok: false; reason: "denied" | "not_ready" };
export type LatestContentAdminDeps = {
  resolveAdmin: () => Promise<LatestContentAdminCheck>;
  getClient: () => Promise<LatestContentAdminRpcClient | null>;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : null);
/** 미래 시각도 관리자에게는 보여 준다(형식만 본다). */
const FAR_FUTURE = new Date(8.64e15);

class Denied extends Error {}

/** 한 채널 응답 → 수와 항목. 모양이 틀리면 null(그 채널 error). 주소 판정에 걸린 항목은 뺀다. */
export function parseLatestContentAdminChannel(channel: LatestContentChannel, raw: unknown):
  { shown: number; hidden: number; items: LatestContentAdminItem[] } | null {
  if (!isObj(raw) || !Array.isArray(raw.items)) return null;
  const shown = count(raw.shown);
  const hidden = count(raw.hidden);
  if (shown === null || hidden === null) return null;
  const items: LatestContentAdminItem[] = [];
  try {
    for (const r of raw.items) {
      if (!isObj(r) || typeof r.hidden !== "boolean") return null;
      const c = parseCandidate(r);
      const u = httpsUrl(c.url);
      const at = publishedAtOf(c.published_at, FAR_FUTURE);
      if (!u || !hostAllowed(channel, u, c.site) || !at) continue;
      items.push({
        key: latestContentAdminKey({ channel, source: c.source, ref: c.ref }),
        channel,
        title: c.title === null ? null : publicTitle(c.title),
        summary: c.text === null ? null : plainExcerpt(c.text),
        url: u.href,
        publishedAt: at,
        hidden: r.hidden,
      });
    }
  } catch {
    return null;
  }
  return { shown, hidden, items };
}

const byLatest = (a: LatestContentAdminItem, b: LatestContentAdminItem) =>
  Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** 관리자 화면 읽기. opts는 화면 주소 값(?channel=&hiddenPage=) 그대로 넘겨도 된다(틀리면 첫 응답). */
export async function loadLatestContentAdmin(deps: LatestContentAdminDeps, opts?: LatestContentAdminOptions): Promise<LatestContentAdminResult> {
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { status: admin.reason };
  const client = await deps.getClient();
  if (!client) return { status: "not_ready" };
  const mode = latestContentAdminMode(opts);
  const channels = {} as Record<LatestContentChannel, LatestContentAdminChannelState>;
  const items: LatestContentAdminItem[] = [];
  let hiddenPage: { channel: LatestContentChannel; page: number; hasMore: boolean } | null = null;
  try {
    await Promise.all(LATEST_CONTENT_CHANNELS.map(async (channel) => {
      const paged = mode.kind === "hidden_page" && mode.channel === channel;
      const params = mode.kind === "overview"
        ? { p_channel: channel, p_mode: "overview", p_hidden_offset: null }
        : paged
          ? { p_channel: channel, p_mode: "hidden_page", p_hidden_offset: (mode.page - 1) * LATEST_CONTENT_ADMIN_HIDDEN_PAGE_SIZE }
          : { p_channel: channel, p_mode: "counts", p_hidden_offset: null };
      let parsed: ReturnType<typeof parseLatestContentAdminChannel> = null;
      try {
        const { data, error } = await client.rpc(LATEST_CONTENT_ADMIN_RPC.list, params);
        if (error) {
          if (latestContentNoticeOfDbError(error) === "denied") throw new Denied();
        } else {
          parsed = parseLatestContentAdminChannel(channel, data);
        }
      } catch (e) {
        if (e instanceof Denied) throw e;
        parsed = null;
      }
      if (!parsed) {
        channels[channel] = { state: "error" };
        return;
      }
      channels[channel] = { state: "ok", shown: parsed.shown, hidden: parsed.hidden, hiddenMore: parsed.hidden > LATEST_CONTENT_ADMIN_HIDDEN_PAGE_SIZE };
      items.push(...parsed.items);
      if (paged && mode.kind === "hidden_page") {
        hiddenPage = { channel, page: mode.page, hasMore: parsed.hidden > mode.page * LATEST_CONTENT_ADMIN_HIDDEN_PAGE_SIZE };
      }
    }));
  } catch (e) {
    if (e instanceof Denied) return { status: "denied" };
    return { status: "error" };
  }
  const seen = new Set<string>();
  const unique = items.sort(byLatest).filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)));
  return { status: "ok", data: { items: unique, channels, hiddenPage } };
}

/** 노출 중지·다시 노출 실행. 화면 상태(seq +1)로 돌려준다. */
export async function runLatestContentVisibility(
  deps: LatestContentAdminDeps,
  parsed: ParsedLatestContentVisibilityForm,
  prev: LatestContentVisibilityState,
): Promise<LatestContentVisibilityState> {
  const seq = prev.seq + 1;
  if (!parsed.ok) return { notice: "invalid", key: parsed.key, seq };
  const key = parsed.key;
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { notice: admin.reason === "denied" ? "denied" : "error", key, seq };
  const client = await deps.getClient();
  if (!client) return { notice: "error", key, seq };
  try {
    const { data, error } = await client.rpc(LATEST_CONTENT_ADMIN_RPC.setHidden, parsed.params);
    if (error) return { notice: latestContentNoticeOfDbError(error), key, seq };
    if (!isObj(data) || typeof data.changed !== "boolean" || data.hidden !== parsed.params.p_hidden) return { notice: "error", key, seq };
    return { notice: data.changed ? (parsed.params.p_hidden ? "hidden" : "shown") : "unchanged", key, seq };
  } catch {
    return { notice: "error", key, seq };
  }
}
