/**
 * 공통 원문 server action의 입력 해석·결과 변환(순수 함수, 시험 대상). 서버 함수는 부르지 않는다.
 * 계약: .ai/results/BE-COMMON-SOURCE-SERVER-WIRING-ON-55876D71-CC-BACKEND-01.md §2·§3
 * - 성공 data는 DB 응답에서 ok만 뺀 snake_case → 부품 parse.ts로 읽는다.
 * - 실패 { code, message, confirm?, supportedPath? }. 이 층이 더하는 코드는 NOT_CONFIGURED·DENIED·INVALID_INPUT·FAILED뿐.
 * - 사진 고르기: null = 아직 안 고름(서버가 IMAGE_CHOICE_REQUIRED), [] = 사진 없이. 섞지 않는다.
 */
import { toSourceError } from "@/components/common-source/labels";
import { decodeCursor } from "@/components/common-source/source-picker";
import { KIT_IMAGE_MAX, type KitChannel } from "@/components/common-source/image-pick";
import type { RefreshOutcome, SourceCursor, SourceError } from "@/components/common-source/types";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_RE = /^\d{1,9}$/;
export const KIT_CHANNELS: readonly KitChannel[] = ["threads", "instagram", "naver_blog", "wordpress"];

const str = (fd: FormData, k: string): string => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const int = (raw: string): number | null => (INT_RE.test(raw) ? Number(raw) : null);
export const isKitChannel = (v: string): v is KitChannel => (KIT_CHANNELS as readonly string[]).includes(v);

/** 서버 실패(Backend 층) → 화면 오류. DENIED는 관리자 전용 안내, 이 층의 NOT_CONFIGURED·FAILED는 원래 코드를 남긴 UNKNOWN. */
export type HubFail = { ok: false; code: string; message: string; confirm?: { changedKeys: string[]; targetVersion: number; sourceVersion: number }; supportedPath?: "hub_target" };
export function failToSourceError(out: Pick<HubFail, "code"> & { image_index?: unknown }): SourceError {
  if (out.code === "DENIED") return { code: "ADMIN_ONLY" };
  return toSourceError(out.code, { image_index: out.image_index });
}

/**
 * refreshTarget 결과 → 갱신 화면 상태. 확인(NEEDS_CONFIRM)은 confirm의 두 판 번호가 다 있을 때만 확인 칸을 연다.
 * confirm이 없으면(Backend가 두 판 번호를 못 받음) 확인 없이 덮어쓰지 않도록 오류로 보낸다.
 */
export function refreshOutcomeOf(out: { ok: true; data: { target?: unknown } } | HubFail): RefreshOutcome {
  if (out.ok) {
    const t = (out.data?.target && typeof out.data.target === "object" ? out.data.target : {}) as Record<string, unknown>;
    const v = (x: unknown) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
    return { kind: "done", targetVersion: v(t.version), sourceVersion: v(t.source_version) };
  }
  if (out.code === "NEEDS_CONFIRM") {
    const c = out.confirm;
    const ok = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
    if (!c || !ok(c.targetVersion) || !ok(c.sourceVersion)) return { kind: "error", error: { code: "UNKNOWN", raw: "NEEDS_CONFIRM" } };
    return { kind: "confirm", changedKeys: (c.changedKeys ?? []).filter((k) => typeof k === "string"), targetVersion: c.targetVersion, sourceVersion: c.sourceVersion };
  }
  return { kind: "error", error: failToSourceError(out) };
}

/**
 * 사진 고르기 양식 → imageChoice.
 * - 쓰레드·인스타(SingleImagePick): image_choice = 순번 | "none". 값이 없으면 null(아직 안 고름).
 * - 네이버블로그(MultiImagePick): image_choice_present=1이 있어야 고른 것으로 본다. 체크 0개면 [](사진 없이), 표시가 없으면 null.
 *   번호는 원문 순서(오름차순)로 보낸다(계약: 네이버는 오름차순만).
 * 숫자가 아니거나 한도·사진 수를 넘으면 invalid(서버를 부르지 않음).
 */
export type ImageChoiceParse = { ok: true; value: number[] | null } | { ok: false };
export function parseImageChoice(fd: FormData, channel: KitChannel, imageCount: number): ImageChoiceParse {
  if (channel === "naver_blog" || channel === "wordpress") {
    if (str(fd, "image_choice_present") !== "1") return { ok: true, value: null };
    const raw = fd.getAll("image_choice").map((v) => (typeof v === "string" ? int(v.trim()) : null));
    if (raw.some((n) => n === null)) return { ok: false };
    const nums = [...new Set(raw as number[])].sort((a, b) => a - b);
    if (nums.length !== raw.length || nums.length > KIT_IMAGE_MAX[channel] || nums.some((n) => n >= imageCount)) return { ok: false };
    return { ok: true, value: nums };
  }
  const all = fd.getAll("image_choice");
  if (all.length === 0) return { ok: true, value: null };
  if (all.length > 1) return { ok: false };
  const v = typeof all[0] === "string" ? all[0].trim() : "";
  if (v === "none") return { ok: true, value: [] };
  const n = int(v);
  if (n === null || n >= imageCount) return { ok: false };
  return { ok: true, value: [n] };
}

/** 원문 고르기 양식(SourcePicker 단추) → 다음 할 일. */
export type PickerIntent =
  | { kind: "new" }
  | { kind: "search"; query: string }
  | { kind: "more"; query: string; cursor: SourceCursor }
  | { kind: "use"; sourceId: string }
  | { kind: "open"; sourceId: string }
  | { kind: "invalid" };
export function parsePickerForm(fd: FormData): PickerIntent {
  const query = str(fd, "q").slice(0, 100);
  if (str(fd, "start") === "new") return { kind: "new" };
  const use = str(fd, "source_id");
  if (use) return UUID_RE.test(use) ? { kind: "use", sourceId: use } : { kind: "invalid" };
  const open = str(fd, "open_draft");
  if (open) return UUID_RE.test(open) ? { kind: "open", sourceId: open } : { kind: "invalid" };
  const cur = str(fd, "cursor");
  if (cur) {
    const c = decodeCursor(cur);
    return c && UUID_RE.test(c.id) && !Number.isNaN(Date.parse(c.updatedAt)) ? { kind: "more", query, cursor: c } : { kind: "invalid" };
  }
  return { kind: "search", query };
}

/** 갱신 양식 → refreshTarget 입력. 두 판 번호는 화면이 본 값(또는 확인 칸이 받은 값)을 그대로 보낸다. */
export type RefreshForm = { targetId: string; expectedTargetVersion: number; expectedSourceVersion: number; overwriteConfirmed: boolean };
export function parseRefreshForm(fd: FormData): RefreshForm | null {
  const targetId = str(fd, "target_id");
  const t = int(str(fd, "expected_target_version"));
  const s = int(str(fd, "expected_source_version"));
  if (!UUID_RE.test(targetId) || t === null || s === null || t < 1 || s < 1) return null;
  return { targetId, expectedTargetVersion: t, expectedSourceVersion: s, overwriteConfirmed: str(fd, "overwrite_confirmed") === "1" };
}

/** 원문 → 키트 글 양식 → createKitPost 입력(사진 고르기 제외). */
export type KitPostForm = { itemId: string; version: number; channel: KitChannel; requestKey: string };
export function parseKitPostForm(fd: FormData): KitPostForm | null {
  const itemId = str(fd, "source_id");
  const version = int(str(fd, "source_version"));
  const channel = str(fd, "channel");
  const requestKey = str(fd, "request_key");
  if (!UUID_RE.test(itemId) || version === null || version < 1 || !isKitChannel(channel) || !UUID_RE.test(requestKey)) return null;
  return { itemId, version, channel, requestKey };
}

// ---------------------------------------------------------------- 주소
export const PUBLISH_NEW = "/admin/publish/new";
const KIT_BASE: Record<KitChannel, string> = { threads: "/admin/automation/threads/posts", instagram: "/admin/automation/instagram/posts", naver_blog: "/admin/automation/blog/posts", wordpress: "/admin/automation/wp/posts" };
/** 키트 채널의 '새 원문'은 키트 안 새 글 쓰기(키트 안쪽은 그대로, 저장 뒤 키트 띠에서 원문으로 보냄). */
export const KIT_NEW: Record<Exclude<KitChannel, "wordpress">, string> = { threads: "/admin/automation/threads/posts/new", instagram: "/admin/automation/instagram/posts/new", naver_blog: "/admin/automation/blog/write" };
export const kitEditHref = (channel: KitChannel, kitPostId: string) => `${KIT_BASE[channel]}/${encodeURIComponent(kitPostId)}${channel === "wordpress" ? "" : "/edit"}`;
export const KIT_POST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** 원문 고르기 화면이 줄마다 넣는 숨은 칸(이 채널 키트 글 번호). 단추는 원문 번호만 보내므로 열 키트 글은 이 칸으로 안다. */
export const kitPostField = (sourceId: string) => `kit_post_${sourceId}`;

/** 원문 고르기 화면 주소. 빈 값은 빼고 순서를 고정한다(시험·뒤로 가기 같은 주소). start=new는 허브 채널의 채널 붙은 새 원문 쓰기. */
export function pickerHref(channel: string, extra: { start?: "new"; q?: string; cursor?: string; source?: string; error?: string; raw?: string; rk?: string } = {}): string {
  const p = new URLSearchParams({ channel });
  for (const k of ["start", "q", "cursor", "source", "error", "raw", "rk"] as const) {
    const v = extra[k];
    if (v) p.set(k, v);
  }
  return `${PUBLISH_NEW}?${p.toString()}`;
}

// ---------------------------------------------------------------- 화면 주소 읽기
const PICK_CHANNELS = ["threads", "instagram", "naver_blog", "tistory", "wordpress"] as const;
export type PickChannel = (typeof PICK_CHANNELS)[number];
/**
 * 공통 원문에서 새 글을 시작하는 티스토리·워드프레스는 저장 뒤 채널 선택을 이어 간다.
 * 티스토리는 허브 초안 확인, 워드프레스는 키트 초안의 사진 선택을 연다.
 */
export const HUB_PICK_CHANNELS = ["tistory", "wordpress"] as const;
export type HubPickChannel = (typeof HUB_PICK_CHANNELS)[number];
export const isHubPickChannel = (v: unknown): v is HubPickChannel => typeof v === "string" && (HUB_PICK_CHANNELS as readonly string[]).includes(v);
export type PickQuery = { channel: PickChannel; start: boolean; q: string; cursor: SourceCursor | null; source: string | null; error: SourceError | null; rk: string | null };
/** /admin/publish/new 주소 값 → 원문 고르기 상태. channel이 없거나 틀리면 null(기존 새 원문 쓰기 화면). */
export function parsePickQuery(sp: Record<string, string | string[] | undefined>): PickQuery | null {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const channel = one("channel");
  if (!(PICK_CHANNELS as readonly string[]).includes(channel)) return null;
  const cur = decodeCursor(one("cursor"));
  const source = one("source");
  const rk = one("rk");
  const code = one("error");
  return {
    channel: channel as PickChannel,
    start: one("start") === "new",
    q: one("q").slice(0, 100),
    cursor: cur && UUID_RE.test(cur.id) && !Number.isNaN(Date.parse(cur.updatedAt)) ? cur : null,
    source: UUID_RE.test(source) ? source : null,
    error: code ? (code === "UNKNOWN" ? { code: "UNKNOWN", raw: one("raw").slice(0, 40) || undefined } : toSourceError(code)) : null,
    rk: UUID_RE.test(rk) ? rk : null,
  };
}

/** listSources 성공 data → 원문 번호별 이 채널 키트 글 번호(키트 초안 열기용). 서버가 본인 글로 표시한(mine) 것만. */
export function kitPostsFor(data: unknown, channel: string): Record<string, string> {
  const out: Record<string, string> = {};
  const rows = data && typeof data === "object" && Array.isArray((data as { sources?: unknown }).sources) ? (data as { sources: unknown[] }).sources : [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const s = r as { id?: unknown; kit_posts?: unknown };
    if (typeof s.id !== "string" || !UUID_RE.test(s.id) || !Array.isArray(s.kit_posts)) continue;
    for (const k of s.kit_posts) {
      const kp = (k && typeof k === "object" ? k : {}) as { channel?: unknown; kit_post_id?: unknown; mine?: unknown };
      if (kp.channel === channel && kp.mine === true && typeof kp.kit_post_id === "string" && KIT_POST_ID_RE.test(kp.kit_post_id)) out[s.id] = kp.kit_post_id;
    }
  }
  return out;
}
