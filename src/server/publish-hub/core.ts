/**
 * 발행 허브 H1 — 관리자 서버 함수(순수 의존성 주입, 시험 대상). DB 함수는 migration 20261209220000_publish_hub.sql.
 * - actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자여야 한다. DB 함수가 distribution_assert_admin_actor로 다시 확인한다(아니면 42501).
 * - 결과 모양: { ok: true, data } | { ok: false, code, message[, blocks] }. 문장은 화면에 그대로 보여도 되는 쉬운 말.
 * - 비밀값(워드프레스 응용 프로그램 비밀번호)은 결과·오류 문장·로그에 싣지 않는다.
 * - 실제 게시(발행기·어댑터)는 H2·H3 모듈. 여기서는 게시 요청을 보내지 않는다.
 */
import { isDbTimestamptz, isTistoryQueueCursor, type TistoryQueueCursor } from "@/lib/publish-hub/tistory-cursor";
import type { KeyringResult } from "../distribution/connections/crypto";
import {
  buildPreview,
  HUB_LIMITS,
  isHubPlatform,
  parsePreview,
  previewBlocks,
  sanitizeHubHtml,
  type HubBlock,
  type HubImage,
  type HubItemInput,
  type HubPlatform,
  type HubPreview,
} from "./transform";
import { decryptWpPassword, encryptWpPassword, normalizeWpAppPassword, WP_PASSWORD_PROVIDER, type WpPasswordEnvelope } from "./wp-password";

export type HubRpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
export type HubDeps = { getClient: () => HubRpc | null; loadKeyring: () => KeyringResult };

export type HubErrorCode =
  | "NOT_CONFIGURED"
  | "DENIED"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_TRANSITION"
  | "BLOCKED"
  | "FAILED";
export type HubOutcome<T> = { ok: true; data: T } | { ok: false; code: HubErrorCode; message: string; blocks?: Partial<Record<HubPlatform, HubBlock[]>> };

export const HUB_RPC = Object.freeze({
  saveItem: "publish_hub_save_item",
  archiveItem: "publish_hub_archive_item",
  saveTarget: "publish_hub_save_target",
  queue: "publish_hub_queue",
  cancelTarget: "publish_hub_cancel_target",
  resolve: "publish_hub_resolve",
  listItems: "publish_hub_list_items",
  getItem: "publish_hub_get_item",
  getSettings: "publish_hub_get_settings",
  getHandoff: "publish_hub_get_handoff",
  markHandoffCopied: "publish_hub_mark_handoff_copied",
  listTistoryQueue: "publish_hub_list_tistory_queue",
  saveSettings: "publish_hub_save_settings",
  getHubControls: "distribution_get_hub_live_controls",
  setControl: "distribution_set_live_control",
  saveKey: "distribution_save_operator_api_key",
  deleteKey: "distribution_delete_operator_api_key",
  readKeys: "distribution_read_operator_api_keys",
} as const);

const MSG = {
  notConfigured: "지금은 처리할 수 없습니다. 잠시 뒤 다시 해 주세요.",
  denied: "승인된 관리자만 할 수 있습니다.",
  failed: "처리하지 못했습니다. 잠시 뒤 다시 해 주세요.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isPosInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const fail = <T>(code: HubErrorCode, message: string): HubOutcome<T> => ({ ok: false, code, message });
const invalid = <T>(message: string): HubOutcome<T> => fail<T>("INVALID_INPUT", message);

function errCode(e: unknown): string | null {
  const o = obj(e);
  return o && typeof o.code === "string" ? o.code : null;
}

const DB_CODES = new Set<HubErrorCode>(["INVALID_INPUT", "NOT_FOUND", "CONFLICT", "INVALID_TRANSITION"]);

/** DB 함수 한 번. 42501 = 관리자 아님. { ok:false, code, message }는 DB 문장 그대로(쉬운 말로 써 둠). */
async function call<T>(deps: HubDeps, fn: string, args: Record<string, unknown>, pick: (d: Record<string, unknown>) => T | null): Promise<HubOutcome<T>> {
  const client = deps.getClient();
  if (!client) return fail("NOT_CONFIGURED", MSG.notConfigured);
  let res: { data: unknown; error: unknown };
  try {
    res = await client.rpc(fn, args);
  } catch {
    return fail("FAILED", MSG.failed);
  }
  if (res.error) return errCode(res.error) === "42501" ? fail("DENIED", MSG.denied) : fail("FAILED", MSG.failed);
  const d = obj(res.data);
  if (!d) return fail("FAILED", MSG.failed);
  if (d.ok === false) {
    const code = typeof d.code === "string" && DB_CODES.has(d.code as HubErrorCode) ? (d.code as HubErrorCode) : "FAILED";
    return fail(code, typeof d.message === "string" && d.message ? d.message : MSG.failed);
  }
  if (d.ok !== true) return fail("FAILED", MSG.failed);
  const picked = pick(d);
  return picked === null ? fail("FAILED", MSG.failed) : { ok: true, data: picked };
}

// ---------------------------------------------------------------- 모양
export type HubItem = HubItemInput & { id: string; version: number; createdAt: string; createdBy: string | null; updatedAt: string; archivedAt: string | null };
export type TistoryHandoff = { title: string; html: string; tags: string[]; packageHash: string; copiedAt: string | null; writeUrl: string | null };

const packageHashPattern = /^[a-f0-9]{64}$/;

export async function getTistoryHandoff(deps: HubDeps, input: { actorId: string; targetId: string }): Promise<HubOutcome<TistoryHandoff>> {
  if (!isUuid(input.actorId) || !isUuid(input.targetId)) return invalid("발행 줄을 확인하지 못했습니다.");
  return call(deps, HUB_RPC.getHandoff, { p_actor_id: input.actorId, p_target_id: input.targetId }, (d) => {
    const handoff = obj(d.package);
    if (d.platform !== "tistory" || d.status !== "needs_human" || !handoff) return null;
    const { title, html, tags, package_hash: packageHash } = handoff;
    if (typeof title !== "string" || typeof html !== "string" || typeof packageHash !== "string" || !packageHashPattern.test(packageHash)) return null;
    if (!Array.isArray(tags) || !tags.every((tag): tag is string => typeof tag === "string")) return null;
    const blogUrl = typeof d.blog_url === "string" && /^https:\/\/[a-z0-9-]+\.tistory\.com\/?$/i.test(d.blog_url) ? d.blog_url : null;
    return {
      title, html, tags, packageHash,
      copiedAt: typeof handoff.copied_at === "string" ? handoff.copied_at : null,
      writeUrl: blogUrl ? new URL("/manage/newpost", blogUrl).href : null,
    };
  });
}

/** 티스토리 수동 발행 대기 목록 한 쪽(읽기만). 다음 위치는 DB가 준 시각 글자 그대로 돌려보낸다(마이크로초까지 유지). */
export type { TistoryQueueCursor };
export type TistoryQueueEntry = { targetId: string; itemId: string; title: string; waitingSince: string; preparedAt: string | null; copiedAt: string | null };
export type TistoryQueuePage = { rows: TistoryQueueEntry[]; total: number; nextCursor: TistoryQueueCursor | null };
export const TISTORY_QUEUE_MAX = 100;
/** DB가 내보내는 timestamptz 모양만(화면 주소 검사와 같은 규칙, R3). 글자는 그대로 둔다. */
const isTime = isDbTimestamptz;
const timeOrNull = (v: unknown): string | null | undefined => (v === null ? null : isTime(v) ? v : undefined);

export async function listTistoryQueue(deps: HubDeps, input: { actorId: string; limit: number; after?: TistoryQueueCursor | null }): Promise<HubOutcome<TistoryQueuePage>> {
  const after = input.after ?? null;
  if (!isUuid(input.actorId) || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > TISTORY_QUEUE_MAX) return invalid("목록을 확인하지 못했습니다.");
  if (after && !isTistoryQueueCursor(after)) return invalid("다음 목록 위치가 올바르지 않습니다.");
  return call(deps, HUB_RPC.listTistoryQueue, {
    p_actor_id: input.actorId, p_limit: input.limit, p_after_at: after?.waitingSince ?? null, p_after_id: after?.targetId ?? null,
  }, (d) => {
    if (!Array.isArray(d.rows) || !Number.isInteger(d.total) || (d.total as number) < 0) return null;
    const rows: TistoryQueueEntry[] = [];
    for (const raw of d.rows) {
      const r = obj(raw);
      if (!r || !isUuid(r.target_id) || !isUuid(r.item_id) || typeof r.title !== "string" || !isTime(r.waiting_since)) return null;
      const preparedAt = timeOrNull(r.prepared_at), copiedAt = timeOrNull(r.copied_at);
      if (preparedAt === undefined || copiedAt === undefined) return null;
      rows.push({ targetId: r.target_id, itemId: r.item_id, title: r.title, waitingSince: r.waiting_since, preparedAt, copiedAt });
    }
    let nextCursor: TistoryQueueCursor | null = null;
    if (d.next_cursor !== null && d.next_cursor !== undefined) {
      const c = obj(d.next_cursor);
      if (!c || !isUuid(c.target_id) || !isTime(c.waiting_since)) return null;
      nextCursor = { waitingSince: c.waiting_since, targetId: c.target_id };
    }
    return { rows, total: d.total as number, nextCursor };
  });
}

export async function markTistoryHandoffCopied(deps: HubDeps, input: { actorId: string; targetId: string; packageHash: string }): Promise<HubOutcome<{ copiedAt: string }>> {
  if (!isUuid(input.actorId) || !isUuid(input.targetId) || !packageHashPattern.test(input.packageHash)) return invalid("복사한 내용을 확인하지 못했습니다.");
  return call(deps, HUB_RPC.markHandoffCopied, {
    p_actor_id: input.actorId, p_target_id: input.targetId, p_package_hash: input.packageHash,
  }, (d) => typeof d.copied_at === "string" ? { copiedAt: d.copied_at } : null);
}
export type HubTarget = {
  id: string;
  itemId: string;
  platform: HubPlatform;
  preview: Record<string, unknown>;
  status: string;
  scheduledAt: string | null;
  externalUrl: string | null;
  externalId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  finalSent: boolean;
  resendApprovals: number;
  publishedAt: string | null;
  version: number;
  /** 초안을 만들 때 쓴 원문 판(공통 원문 전 초안·모양이 틀린 값은 null). */
  sourceVersion: number | null;
  /** 원문의 지금 판(없거나 틀리면 null). */
  latestVersion: number | null;
  /** 원문이 초안을 만든 뒤 바뀌었는지(DB 판정, true일 때만 true). */
  stale: boolean;
  /** 원문에서 만든 뒤 손으로 고쳤는지(DB 판정, true일 때만 true). */
  edited: boolean;
};
export type HubListRow = { id: string; title: string; createdAt: string; archivedAt: string | null; version: number; targets: { id: string; platform: HubPlatform; status: string; externalUrl: string | null; scheduledAt: string | null; errorCode: string | null }[] };

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export function parseItem(v: unknown): HubItem | null {
  const o = obj(v);
  if (!o || !isUuid(o.id) || typeof o.title !== "string" || typeof o.body_html !== "string" || typeof o.summary !== "string") return null;
  if (!Array.isArray(o.tags) || !Array.isArray(o.images) || !isPosInt(o.version) || typeof o.created_at !== "string" || typeof o.updated_at !== "string") return null;
  return {
    id: o.id,
    title: o.title,
    bodyHtml: o.body_html,
    summary: o.summary,
    tags: o.tags.filter((t): t is string => typeof t === "string"),
    images: (o.images as unknown[]).flatMap((i) => {
      const r = obj(i);
      return r && typeof r.path === "string" ? [typeof r.alt === "string" ? { path: r.path, alt: r.alt } : { path: r.path }] : [];
    }),
    coverIndex: Number.isInteger(o.cover_index) ? (o.cover_index as number) : null,
    linkUrl: str(o.link_url),
    version: o.version,
    createdAt: o.created_at,
    createdBy: str(o.created_by),
    updatedAt: o.updated_at,
    archivedAt: str(o.archived_at),
  };
}

export function parseTarget(v: unknown): HubTarget | null {
  const o = obj(v);
  if (!o || !isUuid(o.id) || !isUuid(o.item_id) || !isHubPlatform(o.platform) || typeof o.status !== "string" || !isPosInt(o.version)) return null;
  return {
    id: o.id,
    itemId: o.item_id,
    platform: o.platform,
    preview: obj(o.preview) ?? {},
    status: o.status,
    scheduledAt: str(o.scheduled_at),
    externalUrl: str(o.external_url),
    externalId: str(o.external_id),
    errorCode: str(o.error_code),
    errorMessage: str(o.error_message),
    finalSent: o.final_sent === true,
    resendApprovals: Number.isInteger(o.resend_approvals) ? (o.resend_approvals as number) : 0,
    publishedAt: str(o.published_at),
    version: o.version,
    // 아래 넷은 공통 원문 이전 초안과 호환: 없거나 모양이 틀려도 실패로 보지 않는다.
    sourceVersion: isPosInt(o.source_version) ? o.source_version : null,
    latestVersion: isPosInt(o.latest_version) ? o.latest_version : null,
    stale: o.stale === true,
    edited: o.edited === true,
  };
}

const parseTargets = (v: unknown): HubTarget[] | null => {
  if (!Array.isArray(v)) return null;
  const out = v.map(parseTarget);
  return out.every((t): t is HubTarget => t !== null) ? out : null;
};

// ---------------------------------------------------------------- 원문
export type SaveItemInput = {
  actorId: string;
  itemId?: string | null;
  expectedVersion?: number | null;
  title: unknown;
  bodyHtml: unknown;
  summary: unknown;
  tags: unknown;
  images: unknown;
  coverIndex: unknown;
  linkUrl: unknown;
};

/** 원문 저장. 본문은 보내기 전에 허용 태그만 남긴다. itemId가 없으면 새로 만든다(expectedVersion 불필요). */
export async function saveItem(deps: HubDeps, input: SaveItemInput): Promise<HubOutcome<HubItem>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  const editing = input.itemId !== undefined && input.itemId !== null;
  if (editing && (!isUuid(input.itemId) || !isPosInt(input.expectedVersion))) return invalid("원문 번호나 판 번호가 올바르지 않습니다.");
  if (typeof input.title !== "string" || typeof input.bodyHtml !== "string") return invalid("제목과 본문을 적어 주세요.");
  if (input.summary !== undefined && input.summary !== null && typeof input.summary !== "string") return invalid("짧은 소개가 올바르지 않습니다.");
  const tags = input.tags ?? [];
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === "string") || tags.length > 100) return invalid("태그가 올바르지 않습니다.");
  const images = input.images ?? [];
  if (!Array.isArray(images) || images.length > HUB_LIMITS.images) return invalid("사진은 10장까지입니다.");
  const cover = input.coverIndex ?? null;
  if (cover !== null && !(Number.isInteger(cover) && (cover as number) >= 0)) return invalid("대표 사진 번호가 올바르지 않습니다.");
  const link = input.linkUrl ?? null;
  if (link !== null && typeof link !== "string") return invalid("원문 링크가 올바르지 않습니다.");
  if (input.bodyHtml.length > HUB_LIMITS.body * 2) return invalid("본문이 너무 깁니다.");
  return call(
    deps,
    HUB_RPC.saveItem,
    {
      p_actor_id: input.actorId,
      p_item_id: editing ? input.itemId : null,
      p_expected_version: editing ? input.expectedVersion : null,
      p_title: input.title,
      p_body_html: sanitizeHubHtml(input.bodyHtml),
      p_summary: (input.summary as string | null | undefined) ?? "",
      p_tags: tags,
      p_images: images,
      p_cover_index: cover,
      p_link_url: link,
    },
    (d) => parseItem(d.item),
  );
}

export async function archiveItem(deps: HubDeps, input: { actorId: string; itemId: unknown; expectedVersion: unknown }): Promise<HubOutcome<HubItem>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(input.itemId) || !isPosInt(input.expectedVersion)) return invalid("원문 번호나 판 번호가 올바르지 않습니다.");
  return call(deps, HUB_RPC.archiveItem, { p_actor_id: input.actorId, p_item_id: input.itemId, p_expected_version: input.expectedVersion }, (d) => parseItem(d.item));
}

export async function listItems(deps: HubDeps, input: { actorId: string; limit?: number; includeArchived?: boolean }): Promise<HubOutcome<HubListRow[]>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  const limit = Number.isInteger(input.limit) ? Math.min(200, Math.max(1, input.limit as number)) : 50;
  return call(deps, HUB_RPC.listItems, { p_actor_id: input.actorId, p_limit: limit, p_include_archived: input.includeArchived === true }, (d) => {
    if (!Array.isArray(d.items)) return null;
    const rows: HubListRow[] = [];
    for (const raw of d.items) {
      const o = obj(raw);
      if (!o || !isUuid(o.id) || typeof o.title !== "string" || typeof o.created_at !== "string" || !isPosInt(o.version) || !Array.isArray(o.targets)) return null;
      const targets: HubListRow["targets"] = [];
      for (const t of o.targets) {
        const r = obj(t);
        if (!r || !isUuid(r.id) || !isHubPlatform(r.platform) || typeof r.status !== "string") return null;
        targets.push({ id: r.id, platform: r.platform, status: r.status, externalUrl: str(r.external_url), scheduledAt: str(r.scheduled_at), errorCode: str(r.error_code) });
      }
      rows.push({ id: o.id, title: o.title, createdAt: o.created_at, archivedAt: str(o.archived_at), version: o.version, targets });
    }
    return rows;
  });
}

export async function getItem(deps: HubDeps, input: { actorId: string; itemId: unknown }): Promise<HubOutcome<{ item: HubItem; targets: HubTarget[] }>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(input.itemId)) return invalid("원문 번호가 올바르지 않습니다.");
  return call(deps, HUB_RPC.getItem, { p_actor_id: input.actorId, p_item_id: input.itemId }, (d) => {
    const item = parseItem(d.item);
    const targets = parseTargets(d.targets);
    return item && targets ? { item, targets } : null;
  });
}

// ---------------------------------------------------------------- 발행 줄
/** 원문에서 바로 만든 플랫폼 미리보기(화면의 "기본값으로" 단추·첫 생성용). DB를 부르지 않는다. */
export function suggestPreview(platform: HubPlatform, item: HubItemInput): HubPreview {
  return buildPreview(platform, item);
}

export async function saveTarget(
  deps: HubDeps,
  input: { actorId: string; itemId: unknown; platform: unknown; preview: unknown; expectedVersion?: unknown },
): Promise<HubOutcome<HubTarget>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(input.itemId) || !isHubPlatform(input.platform)) return invalid("원문 번호나 플랫폼이 올바르지 않습니다.");
  const ev = input.expectedVersion ?? null;
  if (ev !== null && !isPosInt(ev)) return invalid("판 번호가 올바르지 않습니다.");
  const preview = parsePreview(input.platform, input.preview);
  if (!preview) return invalid("미리보기 모양이 올바르지 않습니다.");
  return call(
    deps,
    HUB_RPC.saveTarget,
    { p_actor_id: input.actorId, p_item_id: input.itemId, p_platform: input.platform, p_preview: preview, p_expected_version: ev },
    (d) => parseTarget(d.target),
  );
}

/**
 * 발행 누름(바로 또는 예약). 고른 플랫폼마다 미리보기를 다시 읽어 막는 조건을 먼저 본다. 하나라도 막히면 아무것도 바꾸지 않고 BLOCKED + 플랫폼별 이유.
 * 스위치·계정 연결은 발행기가 줄마다 본다(꺼져 있으면 그 줄만 failed, 보낸 것 없음).
 */
export async function queuePublish(
  deps: HubDeps,
  input: { actorId: string; itemId: unknown; platforms: unknown; scheduledAt?: unknown },
): Promise<HubOutcome<HubTarget[]>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(input.itemId)) return invalid("원문 번호가 올바르지 않습니다.");
  if (!Array.isArray(input.platforms) || input.platforms.length === 0 || !input.platforms.every(isHubPlatform)) return invalid("발행할 플랫폼을 하나 이상 골라 주세요.");
  const platforms = [...new Set(input.platforms as HubPlatform[])];
  let scheduledAt: string | null = null;
  if (input.scheduledAt !== undefined && input.scheduledAt !== null && input.scheduledAt !== "") {
    if (typeof input.scheduledAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(input.scheduledAt) || !Number.isFinite(Date.parse(input.scheduledAt))) {
      return invalid("예약 시각이 올바르지 않습니다.");
    }
    scheduledAt = new Date(input.scheduledAt).toISOString();
  }
  const cur = await getItem(deps, { actorId: input.actorId, itemId: input.itemId });
  if (!cur.ok) return cur;
  const blocks: Partial<Record<HubPlatform, HubBlock[]>> = {};
  for (const p of platforms) {
    const t = cur.data.targets.find((x) => x.platform === p);
    if (!t) {
      blocks[p] = [{ code: "PREVIEW_MISSING", message: "미리보기를 먼저 저장해 주세요." }];
      continue;
    }
    const preview = parsePreview(p, t.preview);
    const b = preview ? previewBlocks(p, preview) : [{ code: "PREVIEW_INVALID", message: "미리보기 모양이 올바르지 않습니다. 다시 저장해 주세요." }];
    if (b.length) blocks[p] = b;
  }
  if (Object.keys(blocks).length) return { ok: false, code: "BLOCKED", message: "발행 전에 고칠 것이 있습니다.", blocks };
  return call(
    deps,
    HUB_RPC.queue,
    { p_actor_id: input.actorId, p_item_id: input.itemId, p_platforms: platforms, p_scheduled_at: scheduledAt },
    (d) => parseTargets(d.targets),
  );
}

export async function cancelTarget(deps: HubDeps, input: { actorId: string; targetId: unknown; expectedVersion: unknown }): Promise<HubOutcome<HubTarget>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(input.targetId) || !isPosInt(input.expectedVersion)) return invalid("발행 줄 번호나 판 번호가 올바르지 않습니다.");
  return call(deps, HUB_RPC.cancelTarget, { p_actor_id: input.actorId, p_target_id: input.targetId, p_expected_version: input.expectedVersion }, (d) => parseTarget(d.target));
}

export const RESOLVE_ACTIONS = ["mark_published", "approve_resend", "dismiss"] as const;
export type ResolveAction = (typeof RESOLVE_ACTIONS)[number];

/** 사람 확인: 주소 적기(mark_published) / 다시 보내기 1회 승인(approve_resend, 사유 필수) / 안 올림으로 닫기(dismiss). */
export async function resolveTarget(
  deps: HubDeps,
  input: { actorId: string; targetId: unknown; expectedVersion: unknown; action: unknown; externalUrl?: unknown; reason?: unknown },
): Promise<HubOutcome<HubTarget>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(input.targetId) || !isPosInt(input.expectedVersion)) return invalid("발행 줄 번호나 판 번호가 올바르지 않습니다.");
  if (typeof input.action !== "string" || !(RESOLVE_ACTIONS as readonly string[]).includes(input.action)) return invalid("모르는 처리입니다.");
  const url = typeof input.externalUrl === "string" ? input.externalUrl.trim() : null;
  const reason = typeof input.reason === "string" ? input.reason.trim() : null;
  return call(
    deps,
    HUB_RPC.resolve,
    { p_actor_id: input.actorId, p_target_id: input.targetId, p_expected_version: input.expectedVersion, p_action: input.action, p_external_url: url || null, p_reason: reason || null },
    (d) => parseTarget(d.target),
  );
}

// ---------------------------------------------------------------- 설정
export type HubSettings = {
  wpSiteUrl: string | null;
  wpUsername: string | null;
  wpDefaultCategoryId: number | null;
  wpPostStatus: "draft" | "publish";
  tistoryBlogUrl: string | null;
  wpPasswordSaved: boolean;
  version: number;
};

export function parseSettings(v: unknown): HubSettings | null {
  const o = obj(v);
  if (!o || (o.wp_post_status !== "draft" && o.wp_post_status !== "publish") || !isPosInt(o.version) || typeof o.wp_password_saved !== "boolean") return null;
  return {
    wpSiteUrl: str(o.wp_site_url),
    wpUsername: str(o.wp_username),
    wpDefaultCategoryId: Number.isInteger(o.wp_default_category_id) ? (o.wp_default_category_id as number) : null,
    wpPostStatus: o.wp_post_status,
    tistoryBlogUrl: str(o.tistory_blog_url),
    wpPasswordSaved: o.wp_password_saved,
    version: o.version,
  };
}

export async function getSettings(deps: HubDeps, input: { actorId: string }): Promise<HubOutcome<HubSettings>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  return call(deps, HUB_RPC.getSettings, { p_actor_id: input.actorId }, (d) => parseSettings(d.settings));
}

export async function saveSettings(
  deps: HubDeps,
  input: { actorId: string; expectedVersion: unknown; wpSiteUrl: unknown; wpUsername: unknown; wpDefaultCategoryId: unknown; wpPostStatus: unknown; tistoryBlogUrl: unknown },
): Promise<HubOutcome<HubSettings>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (!isPosInt(input.expectedVersion)) return invalid("판 번호가 올바르지 않습니다.");
  const s = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : undefined);
  const site = s(input.wpSiteUrl);
  const user = s(input.wpUsername);
  const tistory = s(input.tistoryBlogUrl);
  if (site === undefined || user === undefined || tistory === undefined) return invalid("설정 값이 올바르지 않습니다.");
  const cat = input.wpDefaultCategoryId ?? null;
  if (cat !== null && !isPosInt(cat)) return invalid("기본 분류 번호가 올바르지 않습니다.");
  if (input.wpPostStatus !== "draft" && input.wpPostStatus !== "publish") return invalid("글 상태는 임시 글 또는 공개입니다.");
  return call(
    deps,
    HUB_RPC.saveSettings,
    {
      p_actor_id: input.actorId,
      p_expected_version: input.expectedVersion,
      p_wp_site_url: site?.trim().toLowerCase() || null,
      p_wp_username: user,
      p_wp_default_category_id: cat,
      p_wp_post_status: input.wpPostStatus,
      p_tistory_blog_url: tistory?.trim().toLowerCase() || null,
    },
    (d) => parseSettings(d.settings),
  );
}

// ---------------------------------------------------------------- 워드프레스 응용 프로그램 비밀번호(API 키 저장소)
export type WpPasswordNotice = "saved" | "deleted";

export async function saveWordpressPassword(deps: HubDeps, input: { actorId: string; password: unknown }): Promise<HubOutcome<WpPasswordNotice>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  const value = normalizeWpAppPassword(input.password);
  if (!value) return invalid("응용 프로그램 비밀번호는 워드프레스가 보여 준 24자(띄어쓰기는 빼도 되고 넣어도 됨)를 그대로 붙여 넣어 주세요.");
  const client = deps.getClient();
  const k = deps.loadKeyring();
  if (!client || k.status !== "ok") return fail("NOT_CONFIGURED", MSG.notConfigured);
  const e = encryptWpPassword(k.keyring, value);
  try {
    const res = await client.rpc(HUB_RPC.saveKey, {
      p_actor_id: input.actorId,
      p_provider: WP_PASSWORD_PROVIDER,
      p_key_version: e.keyVersion,
      p_aad_version: e.aadVersion,
      p_ciphertext: e.ciphertext,
      p_nonce: e.nonce,
      p_auth_tag: e.tag,
    });
    if (res.error) return errCode(res.error) === "42501" ? fail("DENIED", MSG.denied) : fail("FAILED", MSG.failed);
    return { ok: true, data: "saved" };
  } catch {
    return fail("FAILED", MSG.failed);
  }
}

export async function deleteWordpressPassword(deps: HubDeps, input: { actorId: string; confirm: unknown }): Promise<HubOutcome<WpPasswordNotice>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (input.confirm !== "yes") return invalid("지우기를 한 번 더 확인해 주세요.");
  const client = deps.getClient();
  if (!client) return fail("NOT_CONFIGURED", MSG.notConfigured);
  try {
    const res = await client.rpc(HUB_RPC.deleteKey, { p_actor_id: input.actorId, p_provider: WP_PASSWORD_PROVIDER });
    if (res.error) return errCode(res.error) === "42501" ? fail("DENIED", MSG.denied) : fail("FAILED", MSG.failed);
    return { ok: true, data: "deleted" };
  } catch {
    return fail("FAILED", MSG.failed);
  }
}

/**
 * 서버 내부(워드프레스 어댑터·연결 시험만): 저장된 비밀번호를 푼 값. 없거나 못 풀면 null.
 * 관리자 확인을 마친 흐름 또는 cron 비밀을 확인한 발행기에서만 부른다. 돌려받은 값을 로그·응답·오류에 싣지 말 것.
 */
export async function readWordpressPassword(deps: HubDeps): Promise<string | null> {
  const k = deps.loadKeyring();
  if (k.status !== "ok") return null;
  const client = deps.getClient();
  if (!client) return null;
  let res;
  try {
    res = await client.rpc(HUB_RPC.readKeys, {});
  } catch {
    return null;
  }
  if (res.error || !Array.isArray(res.data)) return null;
  const row = (res.data as unknown[]).map(obj).find((r) => r?.provider === WP_PASSWORD_PROVIDER);
  if (!row) return null;
  const env: WpPasswordEnvelope = {
    keyVersion: Number(row.key_version),
    aadVersion: row.aad_version === 1 ? 1 : (0 as unknown as 1),
    ciphertext: String(row.ciphertext ?? ""),
    nonce: String(row.nonce ?? ""),
    tag: String(row.auth_tag ?? ""),
  };
  return decryptWpPassword(k.keyring, env);
}

// ---------------------------------------------------------------- 게시 스위치(워드프레스·티스토리)
export const HUB_SWITCH_SCOPES = ["wordpress", "tistory", "blogger"] as const; // blogger: 워드프레스 키트 구글 블로그(2026-12-12, 처음엔 꺼짐)
export type HubSwitchScope = (typeof HUB_SWITCH_SCOPES)[number];
export type HubSwitch = { scope: "global" | HubSwitchScope; liveEnabled: boolean; version: number; reason: string; updatedAt: string };

export async function getHubSwitches(deps: HubDeps, input: { actorId: string }): Promise<HubOutcome<HubSwitch[]>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  const client = deps.getClient();
  if (!client) return fail("NOT_CONFIGURED", MSG.notConfigured);
  try {
    const res = await client.rpc(HUB_RPC.getHubControls, { p_actor_id: input.actorId });
    if (res.error) return errCode(res.error) === "42501" ? fail("DENIED", MSG.denied) : fail("FAILED", MSG.failed);
    if (!Array.isArray(res.data)) return fail("FAILED", MSG.failed);
    const out: HubSwitch[] = [];
    for (const raw of res.data) {
      const r = obj(raw);
      if (!r || (r.scope !== "global" && r.scope !== "wordpress" && r.scope !== "tistory" && r.scope !== "blogger")) continue;
      if (typeof r.live_enabled !== "boolean" || !isPosInt(r.version) || typeof r.reason !== "string" || typeof r.updated_at !== "string") return fail("FAILED", MSG.failed);
      out.push({ scope: r.scope, liveEnabled: r.live_enabled, version: r.version, reason: r.reason, updatedAt: r.updated_at });
    }
    return { ok: true, data: out };
  } catch {
    return fail("FAILED", MSG.failed);
  }
}

/** 워드프레스·티스토리 스위치만 바꾼다(전역·기존 채널은 기존 게시 스위치 화면). 사유 필수, 같은 상태면 changed=false. */
export async function setHubSwitch(
  deps: HubDeps,
  input: { actorId: string; scope: unknown; enabled: unknown; expectedVersion: unknown; reason: unknown },
): Promise<HubOutcome<{ scope: HubSwitchScope; liveEnabled: boolean; version: number; changed: boolean }>> {
  if (!isUuid(input.actorId)) return fail("DENIED", MSG.denied);
  if (typeof input.scope !== "string" || !(HUB_SWITCH_SCOPES as readonly string[]).includes(input.scope)) return invalid("워드프레스·티스토리·구글 블로그 스위치만 바꿀 수 있습니다.");
  if (typeof input.enabled !== "boolean" || !isPosInt(input.expectedVersion)) return invalid("켜기·끄기 값이나 판 번호가 올바르지 않습니다.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason || [...reason].length > 500) return invalid("바꾸는 이유를 500자 안으로 적어 주세요.");
  const client = deps.getClient();
  if (!client) return fail("NOT_CONFIGURED", MSG.notConfigured);
  try {
    const res = await client.rpc(HUB_RPC.setControl, {
      p_actor_id: input.actorId,
      p_scope: input.scope,
      p_enabled: input.enabled,
      p_expected_version: input.expectedVersion,
      p_reason: reason,
    });
    if (res.error) {
      const c = errCode(res.error);
      if (c === "42501") return fail("DENIED", MSG.denied);
      if (c === "40001") return fail("CONFLICT", "다른 곳에서 먼저 바꿨습니다. 새로 불러온 뒤 다시 해 주세요.");
      return fail("FAILED", MSG.failed);
    }
    const d = obj(res.data);
    if (!d || d.scope !== input.scope || typeof d.live_enabled !== "boolean" || !isPosInt(d.version) || typeof d.changed !== "boolean") return fail("FAILED", MSG.failed);
    return { ok: true, data: { scope: input.scope as HubSwitchScope, liveEnabled: d.live_enabled, version: d.version, changed: d.changed } };
  } catch {
    return fail("FAILED", MSG.failed);
  }
}

export type { HubBlock, HubImage, HubPlatform, HubPreview };
