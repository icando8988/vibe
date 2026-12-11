/**
 * 공통 원문 관리자 서버 함수(순수 의존성 주입, 시험 대상). DB 함수는 migration 20261210160000_publish_hub_common_source.sql.
 * - actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자여야 한다. DB 함수가 distribution_assert_admin_actor로 다시 확인한다(아니면 42501 → DENIED).
 * - 성공: { ok: true, data } — data는 DB 응답에서 ok만 뺀 모양 그대로(칸 이름 snake_case, Front parse.ts가 읽음).
 * - 실패: { ok: false, code, message[, confirm][, supportedPath] } — DB 오류 코드는 바꾸지 않고 그대로 넘긴다
 *   (REQUEST_KEY_REUSED, LINK_EXISTS, ARCHIVED, VERSION_CONFLICT, TARGET_LOCKED, NEEDS_CONFIRM, IMAGE_* 등).
 *   이 모듈이 더하는 코드는 NOT_CONFIGURED(연결 없음), DENIED(관리자 아님), INVALID_INPUT(보내기 전 모양 검사), FAILED(DB 오류·모양 이상)뿐.
 * - NEEDS_CONFIRM은 confirm { changedKeys, targetVersion, sourceVersion }를 붙인다. 두 판 번호 중 하나라도 없으면 confirm을 붙이지 않는다(화면이 확인 칸을 열지 않게).
 * - 사진 고르기 imageChoice: null = 아직 안 고름(DB가 IMAGE_CHOICE_REQUIRED), [] = 사진 없이. 두 값을 섞지 않고 그대로 넘긴다.
 * - 넘기기 커서는 { updatedAt, id } 두 값을 함께 보내야 한다(하나만 오면 INVALID_INPUT).
 */
import { captureKitPostToSource, createKitPostFromSource, type CommonSourceDeps } from "./common-source";
import type { HubRpc } from "./core";
import { isHubPlatform } from "./transform";

export type SourceApiDeps = { getClient: () => HubRpc | null; storage: () => CommonSourceDeps | null };

export const SOURCE_RPC = Object.freeze({
  saveSource: "publish_hub_save_source",
  listSources: "publish_hub_list_sources",
  getSource: "publish_hub_get_source",
  createTargetFromSource: "publish_hub_create_target_from_source",
  refreshTarget: "publish_hub_refresh_target",
  listTargetRevisions: "publish_hub_list_target_revisions",
  restoreTargetRevision: "publish_hub_restore_target_revision",
  getKitLink: "publish_hub_get_kit_link",
} as const);

export type SourceConfirm = { changedKeys: string[]; targetVersion: number; sourceVersion: number };
export type SourceFail = { ok: false; code: string; message: string; confirm?: SourceConfirm; supportedPath?: "hub_target" };
export type SourceOutcome<T> = { ok: true; data: T } | SourceFail;
type Row = Record<string, unknown>;

const MSG = {
  notConfigured: "지금은 처리할 수 없습니다. 잠시 뒤 다시 해 주세요.",
  denied: "승인된 관리자만 할 수 있습니다.",
  failed: "처리하지 못했습니다. 잠시 뒤 다시 해 주세요.",
} as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KIT_CHANNELS = ["threads", "instagram", "naver_blog", "wordpress"] as const;
const ORIGINS = ["hub", "threads", "instagram", "naver_blog", "tistory", "wordpress"] as const;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isPosInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const fail = (code: string, message: string): SourceFail => ({ ok: false, code, message });
const invalid = (message: string): SourceFail => fail("INVALID_INPUT", message);
const KIT_POST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isTime = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isCursor = (v: unknown): boolean => isObj(v) && isUuid(v.id) && isTime(v.updated_at);
/** 원문 응답: item.id가 UUID이고 replayed가 불리언 */
const isSaved = (d: Row): boolean => isObj(d.item) && isUuid(d.item.id) && typeof d.replayed === "boolean";
/** 사진 복사 모듈의 자체 오류(DB_ERROR)는 이 층의 고정 오류 FAILED로 */
const fromCopy = (r: SourceFail): SourceFail => (r.code === "DB_ERROR" ? { ...r, code: "FAILED", message: MSG.failed } : r);

/** DB 함수 한 번. 성공이면 ok를 뺀 응답, 실패면 DB 코드 그대로. */
async function call(deps: SourceApiDeps, fn: string, args: Row): Promise<SourceOutcome<Row>> {
  const client = deps.getClient();
  if (!client) return fail("NOT_CONFIGURED", MSG.notConfigured);
  let res: { data: unknown; error: unknown };
  try {
    res = await client.rpc(fn, args);
  } catch {
    return fail("FAILED", MSG.failed);
  }
  if (res.error) return isObj(res.error) && res.error.code === "42501" ? fail("DENIED", MSG.denied) : fail("FAILED", MSG.failed);
  const d = res.data;
  if (!isObj(d)) return fail("FAILED", MSG.failed);
  if (d.ok === false) {
    const code = typeof d.code === "string" && /^[A-Z_]{2,40}$/.test(d.code) ? d.code : "FAILED";
    const out: SourceFail = fail(code, typeof d.message === "string" && d.message ? d.message : MSG.failed);
    if (code === "NEEDS_CONFIRM" && isStrArr(d.changed_keys) && isPosInt(d.target_version) && isPosInt(d.source_version)) {
      out.confirm = { changedKeys: d.changed_keys, targetVersion: d.target_version, sourceVersion: d.source_version };
    }
    return out;
  }
  if (d.ok !== true) return fail("FAILED", MSG.failed);
  const { ok: _ok, ...rest } = d;
  void _ok;
  return { ok: true, data: rest };
}

/** 응답 모양 확인(빠진 칸이면 FAILED, 화면이 깨진 자료를 받지 않게) */
const shape = <T>(r: SourceOutcome<Row>, check: (d: Row) => boolean): SourceOutcome<T> =>
  !r.ok ? r : check(r.data) ? { ok: true, data: r.data as T } : fail("FAILED", MSG.failed);

// ---------------------------------------------------------------- 1. 원문 저장
export type SaveSourceInput = {
  actorId: string;
  itemId: string | null;
  expectedVersion: number | null;
  requestKey: string | null;
  originChannel: (typeof ORIGINS)[number];
  originRef: string | null;
  title: string;
  bodyHtml: string;
  summary: string;
  tags: string[];
  images: { path: string; alt: string }[];
  coverIndex: number | null;
  linkUrl: string | null;
};
export type SaveSourceData = { item: Row; replayed: boolean };
export async function saveSource(deps: SourceApiDeps, i: SaveSourceInput): Promise<SourceOutcome<SaveSourceData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (i.itemId !== null && !isUuid(i.itemId)) return invalid("원문 번호가 올바르지 않습니다.");
  if (i.itemId !== null && !isPosInt(i.expectedVersion)) return invalid("고칠 때는 지금 버전 번호가 필요합니다.");
  if (i.requestKey !== null && !isUuid(i.requestKey)) return invalid("요청 키가 올바르지 않습니다.");
  if (!(ORIGINS as readonly string[]).includes(i.originChannel)) return invalid("처음 작성한 채널이 올바르지 않습니다.");
  if (i.originRef !== null && (typeof i.originRef !== "string" || !KIT_POST_ID.test(i.originRef))) return invalid("키트 글 번호가 올바르지 않습니다.");
  if (typeof i.title !== "string" || typeof i.bodyHtml !== "string" || typeof i.summary !== "string" || !isStrArr(i.tags) || !Array.isArray(i.images)) {
    return invalid("원문 내용이 올바르지 않습니다.");
  }
  if (i.coverIndex !== null && !(Number.isInteger(i.coverIndex) && i.coverIndex >= 0)) return invalid("대표 사진 번호가 올바르지 않습니다.");
  const r = await call(deps, SOURCE_RPC.saveSource, {
    p_actor_id: i.actorId, p_item_id: i.itemId, p_expected_version: i.itemId === null ? null : i.expectedVersion, p_request_key: i.requestKey,
    p_origin_channel: i.originChannel, p_origin_ref: i.originRef, p_title: i.title, p_body_html: i.bodyHtml, p_summary: i.summary,
    p_tags: i.tags, p_images: i.images, p_cover_index: i.coverIndex, p_link_url: i.linkUrl,
  });
  return shape<SaveSourceData>(r, isSaved);
}

// ---------------------------------------------------------------- 2. 목록(두 값 커서)
export type SourceCursor = { updatedAt: string; id: string };
export type ListSourcesData = { sources: Row[]; next_cursor: { updated_at: string; id: string } | null };
export async function listSources(
  deps: SourceApiDeps,
  i: { actorId: string; limit?: number; query?: string | null; cursor?: SourceCursor | null },
): Promise<SourceOutcome<ListSourcesData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  const limit = i.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return invalid("목록 수는 1~100입니다.");
  const c = i.cursor ?? null;
  if (c !== null && (!isObj(c) || typeof c.updatedAt !== "string" || Number.isNaN(Date.parse(c.updatedAt)) || !isUuid(c.id))) {
    return invalid("넘기기 커서는 두 값을 함께 보내 주세요.");
  }
  const q = typeof i.query === "string" && i.query.trim() ? i.query.trim().slice(0, 200) : null;
  const r = await call(deps, SOURCE_RPC.listSources, {
    p_actor_id: i.actorId, p_limit: limit, p_query: q, p_cursor_updated_at: c ? c.updatedAt : null, p_cursor_id: c ? c.id : null,
  });
  // next_cursor: null = 마지막 쪽, 있으면 id(UUID)와 updated_at(올바른 시각) 둘 다 있어야 한다(빠지면 FAILED)
  return shape<ListSourcesData>(r, (d) => Array.isArray(d.sources) && (d.next_cursor === null || isCursor(d.next_cursor)));
}

// ---------------------------------------------------------------- 3. 상세(버전 없으면 최신)
export type GetSourceData = { item: Row; content: Row; versions: Row[] };
export async function getSource(deps: SourceApiDeps, i: { actorId: string; itemId: string; version?: number | null }): Promise<SourceOutcome<GetSourceData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(i.itemId)) return invalid("원문 번호가 올바르지 않습니다.");
  const v = i.version ?? null;
  if (v !== null && !isPosInt(v)) return invalid("원문 버전이 올바르지 않습니다.");
  const r = await call(deps, SOURCE_RPC.getSource, { p_actor_id: i.actorId, p_item_id: i.itemId, p_version: v });
  return shape<GetSourceData>(r, (d) => isObj(d.item) && isObj(d.content) && Array.isArray(d.versions));
}

// ---------------------------------------------------------------- 4. 채널 초안 만들기
export type TargetData = { target: Row; replayed?: boolean; saved_revision?: number };
export async function createTargetFromSource(
  deps: SourceApiDeps,
  i: { actorId: string; itemId: string; sourceVersion: number; platform: string; preview: Row | null },
): Promise<SourceOutcome<TargetData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(i.itemId)) return invalid("원문 번호가 올바르지 않습니다.");
  if (!isPosInt(i.sourceVersion)) return invalid("원문 버전이 올바르지 않습니다.");
  if (!isHubPlatform(i.platform)) return invalid("모르는 플랫폼입니다.");
  if (i.preview !== null && !isObj(i.preview)) return invalid("미리보기 내용이 올바르지 않습니다.");
  const r = await call(deps, SOURCE_RPC.createTargetFromSource, {
    p_actor_id: i.actorId, p_item_id: i.itemId, p_source_version: i.sourceVersion, p_platform: i.platform, p_preview: i.preview,
  });
  return shape<TargetData>(r, (d) => isObj(d.target));
}

// ---------------------------------------------------------------- 5. 초안 갱신(두 판 번호, 덮어쓰기 확인)
export async function refreshTarget(
  deps: SourceApiDeps,
  i: { actorId: string; targetId: string; expectedTargetVersion: number; expectedSourceVersion: number; preview: Row | null; overwriteConfirmed: boolean },
): Promise<SourceOutcome<TargetData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(i.targetId)) return invalid("초안 번호가 올바르지 않습니다.");
  if (!isPosInt(i.expectedTargetVersion) || !isPosInt(i.expectedSourceVersion)) return invalid("초안과 원문의 지금 판 번호를 함께 보내 주세요.");
  if (typeof i.overwriteConfirmed !== "boolean") return invalid("덮어쓰기 확인 값이 필요합니다.");
  if (i.preview !== null && !isObj(i.preview)) return invalid("미리보기 내용이 올바르지 않습니다.");
  const r = await call(deps, SOURCE_RPC.refreshTarget, {
    p_actor_id: i.actorId, p_target_id: i.targetId, p_expected_target_version: i.expectedTargetVersion,
    p_expected_source_version: i.expectedSourceVersion, p_preview: i.preview, p_overwrite_confirmed: i.overwriteConfirmed,
  });
  return shape<TargetData>(r, (d) => isObj(d.target));
}

// ---------------------------------------------------------------- 6·7. 이전 초안 목록·되돌리기
export type RevisionsData = { revisions: Row[] };
export async function listTargetRevisions(deps: SourceApiDeps, i: { actorId: string; targetId: string }): Promise<SourceOutcome<RevisionsData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(i.targetId)) return invalid("초안 번호가 올바르지 않습니다.");
  const r = await call(deps, SOURCE_RPC.listTargetRevisions, { p_actor_id: i.actorId, p_target_id: i.targetId });
  return shape<RevisionsData>(r, (d) => Array.isArray(d.revisions));
}
export async function restoreTargetRevision(
  deps: SourceApiDeps,
  i: { actorId: string; targetId: string; revision: number; expectedTargetVersion: number },
): Promise<SourceOutcome<TargetData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (!isUuid(i.targetId)) return invalid("초안 번호가 올바르지 않습니다.");
  if (!isPosInt(i.revision)) return invalid("되돌릴 초안 번호가 올바르지 않습니다.");
  if (!isPosInt(i.expectedTargetVersion)) return invalid("초안의 지금 판 번호가 필요합니다.");
  const r = await call(deps, SOURCE_RPC.restoreTargetRevision, {
    p_actor_id: i.actorId, p_target_id: i.targetId, p_revision: i.revision, p_expected_target_version: i.expectedTargetVersion,
  });
  return shape<TargetData>(r, (d) => isObj(d.target));
}

// ---------------------------------------------------------------- 8. 키트 글 연결 조회
export type KitLinkData = { linked: boolean } & Row;
export async function getKitLink(deps: SourceApiDeps, i: { actorId: string; channel: string; kitPostId: string }): Promise<SourceOutcome<KitLinkData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  if (!(KIT_CHANNELS as readonly string[]).includes(i.channel) || typeof i.kitPostId !== "string" || !KIT_POST_ID.test(i.kitPostId)) {
    return invalid("키트 채널과 글 번호가 올바르지 않습니다.");
  }
  const r = await call(deps, SOURCE_RPC.getKitLink, { p_actor_id: i.actorId, p_channel: i.channel, p_kit_post_id: i.kitPostId });
  return shape<KitLinkData>(r, (d) => typeof d.linked === "boolean");
}

// ---------------------------------------------------------------- 9·10. 키트 글 ↔ 원문(사진 복사 포함)
export type CaptureData = { item: Row; replayed: boolean };
export async function captureKitPost(
  deps: SourceApiDeps,
  i: { actorId: string; channel: string; kitPostId: string; requestKey: string },
): Promise<SourceOutcome<CaptureData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  const storage = deps.storage();
  if (!storage) return fail("NOT_CONFIGURED", MSG.notConfigured);
  const r = await captureKitPostToSource(storage, { actorId: i.actorId, channel: i.channel, kitPostId: i.kitPostId, requestKey: i.requestKey });
  if (!r.ok) return fromCopy(r);
  // 저장 성공 응답은 원문 번호(UUID)와 다시 부름 여부(불리언)가 다 있어야 성공으로 본다
  if (!isSaved({ item: r.item, replayed: r.replayed })) return fail("FAILED", MSG.failed);
  return { ok: true, data: { item: r.item, replayed: r.replayed as boolean } };
}

export type CreateKitPostData = { kitPostId: string; replayed: boolean };
export async function createKitPost(
  deps: SourceApiDeps,
  i: { actorId: string; itemId: string; version: number; channel: string; requestKey: string; imageChoice: number[] | null },
): Promise<SourceOutcome<CreateKitPostData>> {
  if (!isUuid(i.actorId)) return fail("DENIED", MSG.denied);
  // null(안 고름)과 [](사진 없이)를 그대로 넘긴다
  if (i.imageChoice !== null && !Array.isArray(i.imageChoice)) return invalid("고른 사진 번호가 올바르지 않습니다.");
  const storage = deps.storage();
  if (!storage) return fail("NOT_CONFIGURED", MSG.notConfigured);
  const r = await createKitPostFromSource(storage, {
    actorId: i.actorId, itemId: i.itemId, version: i.version, channel: i.channel, requestKey: i.requestKey, imageChoice: i.imageChoice,
  });
  if (!r.ok) return fromCopy(r);
  if (!KIT_POST_ID.test(r.kitPostId)) return fail("FAILED", MSG.failed);
  return { ok: true, data: { kitPostId: r.kitPostId, replayed: r.replayed } };
}
