/**
 * 최신콘텐츠 노출 관리(관리자) — 타입·상수·키·양식 해석. server-only 아님: 관리자 화면(client)에서도 불러 쓴다.
 * 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.md(r1~r5).
 * - 발행 확인 글은 자동 노출, 관리자가 글마다 노출 중지·다시 노출(주인님 결정 12-11).
 * - 이 파일은 node 전용 모듈(crypto·DB 연결)을 가져오지 않는다. 실행은 admin-run.ts, 실제 연결은 admin.ts(server-only).
 */
import { LATEST_CONTENT_CHANNELS, type LatestContentChannel } from "@/lib/content/latest-content";

export const LATEST_CONTENT_ADMIN_RPC = {
  list: "latest_content_admin_list",
  setHidden: "latest_content_admin_set_hidden",
} as const;
/** 첫 응답의 채널별 최신 글 수와 중지 글 한 쪽 크기(DB 함수와 같은 값). */
export const LATEST_CONTENT_ADMIN_LATEST = 30;
export const LATEST_CONTENT_ADMIN_HIDDEN_PAGE_SIZE = 500;
export const LATEST_CONTENT_ADMIN_MAX_PAGE = 1000;

export type LatestContentAdminItem = {
  /** 노출 변경에 그대로 돌려줄 값(관리자 화면 전용, 모양에 기대지 말 것) */
  key: string;
  channel: LatestContentChannel;
  title: string | null;
  summary: string | null;
  url: string;
  publishedAt: string;
  /** true = 노출 중지됨 */
  hidden: boolean;
};
export type LatestContentAdminChannelState = { state: "ok"; shown: number; hidden: number; hiddenMore: boolean } | { state: "error" };
export type LatestContentAdminData = {
  /** 최신순. 첫 응답 = 채널마다 최신 30 ∪ 공개 중 최신 30 ∪ 중지 앞 500, 쪽 넘김 = 고른 채널 중지 글 그 쪽만 */
  items: LatestContentAdminItem[];
  channels: Record<LatestContentChannel, LatestContentAdminChannelState>;
  hiddenPage: { channel: LatestContentChannel; page: number; hasMore: boolean } | null;
};
export type LatestContentAdminResult = { status: "ok"; data: LatestContentAdminData } | { status: "denied" | "not_ready" | "error" };
export type LatestContentAdminOptions = { channel?: unknown; hiddenPage?: unknown };

export const LATEST_CONTENT_VISIBILITY_NOTICES = ["hidden", "shown", "unchanged", "not_found", "invalid", "denied", "error"] as const;
export type LatestContentVisibilityNotice = (typeof LATEST_CONTENT_VISIBILITY_NOTICES)[number];
export type LatestContentVisibilityState = { notice: LatestContentVisibilityNotice | null; key: string | null; seq: number };
export const INITIAL_LATEST_CONTENT_VISIBILITY_STATE: LatestContentVisibilityState = Object.freeze({ notice: null, key: null, seq: 0 }) as LatestContentVisibilityState;
export const LATEST_CONTENT_VISIBILITY_NOTICE_TEXT: Record<LatestContentVisibilityNotice, string> = {
  hidden: "노출이 중지되었습니다. /latest-content에서 즉시 숨겨집니다.",
  shown: "다시 노출되었습니다. /latest-content에 바로 표시됩니다.",
  unchanged: "이미 그 상태입니다. 바뀐 것은 없습니다.",
  not_found: "이 글은 지금 공개 대상이 아니어서 노출을 중지할 수 없습니다. 목록을 새로고침해 다시 확인해 주세요.",
  invalid: "요청 모양이 올바르지 않습니다. 목록을 새로고침해 다시 시도해 주세요.",
  denied: "승인된 관리자만 노출 상태를 바꿀 수 있습니다.",
  error: "노출 상태를 변경하지 못했습니다. 잠시 후 다시 시도해 주세요.",
};

export type LatestContentKeyParts = { channel: LatestContentChannel; source: "hub" | "kit"; ref: string };
const isChannel = (v: unknown): v is LatestContentChannel => typeof v === "string" && (LATEST_CONTENT_CHANNELS as readonly string[]).includes(v);
const REF = /^[A-Za-z0-9:_-]{1,80}$/;

/** 키 만들기: "채널|출처|원본 id". 원본 id는 uuid 또는 "p:"·"c:" 접두사 붙은 uuid. */
export function latestContentAdminKey(p: LatestContentKeyParts): string {
  return `${p.channel}|${p.source}|${p.ref}`;
}
/** 키 풀기. 모양이 틀리면 null. */
export function parseLatestContentAdminKey(key: unknown): LatestContentKeyParts | null {
  if (typeof key !== "string" || key.length > 120) return null;
  const parts = key.split("|");
  if (parts.length !== 3) return null;
  const [channel, source, ref] = parts as [string, string, string];
  if (!isChannel(channel) || (source !== "hub" && source !== "kit") || !REF.test(ref)) return null;
  return { channel, source, ref };
}

/** 화면 주소 값(?channel=&hiddenPage=) → 조회 방식. 틀린 값은 첫 응답. */
export function latestContentAdminMode(opts: LatestContentAdminOptions | undefined):
  { kind: "overview" } | { kind: "hidden_page"; channel: LatestContentChannel; page: number } {
  const channel = opts?.channel;
  const raw = opts?.hiddenPage;
  const page = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
  if (!isChannel(channel) || !Number.isSafeInteger(page) || page < 1 || page > LATEST_CONTENT_ADMIN_MAX_PAGE) return { kind: "overview" };
  return { kind: "hidden_page", channel, page };
}

export type FormLike = { get(name: string): unknown };
export type ParsedLatestContentVisibilityForm =
  | { ok: true; key: string; params: { p_channel: LatestContentChannel; p_source: "hub" | "kit"; p_ref: string; p_hidden: boolean } }
  | { ok: false; key: string | null };

/** 양식 칸: key(목록의 key 그대로), hidden("1" = 노출 중지, "0" = 다시 노출). */
export function parseLatestContentVisibilityForm(fd: FormLike): ParsedLatestContentVisibilityForm {
  const rawKey = fd.get("key");
  const parts = parseLatestContentAdminKey(rawKey);
  const h = fd.get("hidden");
  const key = typeof rawKey === "string" && parts ? rawKey : null;
  if (!parts || (h !== "1" && h !== "0")) return { ok: false, key };
  return { ok: true, key: rawKey as string, params: { p_channel: parts.channel, p_source: parts.source, p_ref: parts.ref, p_hidden: h === "1" } };
}

/** DB 오류 → 안내. 42501 거부, P0002 공개 대상 아님, 22023 모양 틀림, 그 밖 error. */
export function latestContentNoticeOfDbError(error: unknown): LatestContentVisibilityNotice {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === "42501") return "denied";
  if (code === "P0002") return "not_found";
  if (code === "22023") return "invalid";
  return "error";
}
