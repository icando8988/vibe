/**
 * Backend R3 응답(BE-COMMON-SOURCE-IMPL-ON-215D697-R2-F188BB90 함수 반환 jsonb) → 화면 부품 자료.
 * server action은 RPC 결과를 그대로 넘기고, 모양이 틀리면 부품이 잘못 그리지 않게 여기서 걸러 낸다.
 */
import { toSourceError } from "./labels";
import type { DraftChannel, DraftSourceInfo, DraftStatus, KitLink, SourceChannel, SourceCursor, SourceError, SourceSummary, TargetRevision } from "./types";

type Obj = Record<string, unknown>;
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: SourceError };

const SOURCE_CHANNELS: readonly SourceChannel[] = ["hub", "threads", "instagram", "naver_blog", "tistory", "wordpress"];
const DRAFT_STATUSES: readonly DraftStatus[] = ["draft", "queued", "publishing", "published", "needs_human", "failed", "cancelled", "unknown"];

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const isDraftChannel = (v: unknown): v is DraftChannel => typeof v === "string" && v !== "hub" && (SOURCE_CHANNELS as readonly string[]).includes(v);
/** 모르는 상태는 '확인 필요'(갱신 막힘 쪽으로) */
const status = (v: unknown): DraftStatus => ((DRAFT_STATUSES as readonly unknown[]).includes(v) ? (v as DraftStatus) : "unknown");

function fail(r: Obj): { ok: false; error: SourceError } {
  return { ok: false, error: toSourceError(r.code, { image_index: r.image_index }) };
}

/** publish_hub_list_sources → 목록·다음 쪽 커서. 허브 초안 상태가 키트 글 연결보다 앞선다(키트 글은 '초안'). */
export function parseSourceList(raw: unknown): Parsed<{ sources: SourceSummary[]; nextCursor: SourceCursor | null }> {
  const r = obj(raw);
  if (r.ok !== true || !Array.isArray(r.sources)) return fail(r);
  const sources: SourceSummary[] = [];
  for (const it of r.sources) {
    const s = obj(it);
    const id = str(s.id), version = int(s.version), updatedAt = str(s.updated_at);
    if (!id || version === null || !updatedAt) continue;
    const drafts: SourceSummary["drafts"] = {};
    const hubDraftChannels: DraftChannel[] = [];
    for (const k of Array.isArray(s.kit_posts) ? s.kit_posts : []) {
      const c = obj(k).channel;
      if (isDraftChannel(c)) drafts[c] = "draft";
    }
    for (const t of Array.isArray(s.targets) ? s.targets : []) {
      const o = obj(t);
      if (isDraftChannel(o.platform)) {
        drafts[o.platform] = status(o.status);
        hubDraftChannels.push(o.platform);
      }
    }
    const origin = (SOURCE_CHANNELS as readonly unknown[]).includes(s.origin_channel) ? (s.origin_channel as SourceChannel) : "hub";
    sources.push({ id, title: typeof s.title === "string" ? s.title : "", version, originChannel: origin, imageCount: int(s.image_count) ?? 0, updatedAt, drafts, hubDraftChannels });
  }
  const c = obj(r.next_cursor);
  const cu = str(c.updated_at), ci = str(c.id);
  return { ok: true, value: { sources, nextCursor: cu && ci ? { updatedAt: cu, id: ci } : null } };
}

/** publish_hub_get_kit_link → 키트 띠. */
export function parseKitLink(raw: unknown): Parsed<KitLink> {
  const r = obj(raw);
  if (r.ok !== true) return fail(r);
  if (r.linked !== true) return { ok: true, value: { linked: false } };
  const itemId = str(r.item_id), sv = int(r.source_version), lv = int(r.latest_version);
  if (!itemId || sv === null || lv === null) return { ok: false, error: { code: "UNKNOWN", raw: "BAD_KIT_LINK" } };
  return { ok: true, value: { linked: true, itemId, title: typeof r.title === "string" ? r.title : "", sourceVersion: sv, latestVersion: lv, stale: r.stale === true, origin: r.origin === true, archived: r.archived === true } };
}

/** publish_hub_list_target_revisions → 이전 초안(판 번호 큰 것부터). */
export function parseRevisions(raw: unknown): Parsed<TargetRevision[]> {
  const r = obj(raw);
  if (r.ok !== true || !Array.isArray(r.revisions)) return fail(r);
  const out: TargetRevision[] = [];
  for (const it of r.revisions) {
    const o = obj(it);
    const revision = int(o.revision), createdAt = str(o.created_at);
    if (revision === null || revision < 1 || !createdAt) continue;
    out.push({ revision, sourceVersion: int(o.source_version), createdAt });
  }
  return { ok: true, value: out.sort((a, b) => b.revision - a.revision) };
}

/**
 * publish_hub_target_json + 원문(제목·보관) → 참조 원문 띠. 원문과 잇지 않은 초안(source_version null)은 null(띠 없음).
 * 보관 여부는 target_json에 없어 원문 쪽(get_source item.archived_at 등)에서 받는다.
 */
export function draftInfoFromTarget(target: unknown, source: { title: string; archived: boolean }): DraftSourceInfo | null {
  const t = obj(target);
  const sourceId = str(t.item_id), sv = int(t.source_version), lv = int(t.latest_version);
  if (!sourceId || sv === null || lv === null) return null;
  return { sourceId, sourceTitle: source.title, sourceVersion: sv, latestVersion: lv, stale: t.stale === true, edited: t.edited === true, archived: source.archived, status: status(t.status) };
}
