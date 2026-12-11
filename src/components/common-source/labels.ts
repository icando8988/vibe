import type { DraftChannel, DraftStatus, RefreshOutcome, SourceChannel, SourceError, SourceErrorCode } from "./types";

/** 채널 이름(§13.1 다섯 메뉴 이름, '자동화'를 붙이지 않음). */
export const CHANNEL_LABEL: Record<SourceChannel, string> = {
  hub: "발행 허브",
  threads: "쓰레드",
  instagram: "인스타",
  naver_blog: "네이버블로그",
  tistory: "티스토리",
  wordpress: "워드프레스",
};

export const DRAFT_CHANNELS: readonly DraftChannel[] = ["threads", "instagram", "naver_blog", "tistory", "wordpress"];

export const DRAFT_STATUS_LABEL: Record<DraftStatus, string> = {
  draft: "초안",
  queued: "발행 차례",
  publishing: "보내는 중",
  published: "발행됨",
  needs_human: "직접 발행 대기",
  failed: "실패",
  cancelled: "취소됨",
  unknown: "확인 필요",
};

/** 갱신을 서버가 거절하는 상태(계약 2-3 TARGET_LOCKED). */
export const LOCKED_STATUSES: readonly DraftStatus[] = ["queued", "publishing", "published", "needs_human", "unknown"];

export function isLocked(status: DraftStatus): boolean {
  return LOCKED_STATUSES.includes(status);
}

/** NEEDS_CONFIRM changed_keys 고정값(Backend Q5 답) → 화면 이름. other와 모르는 이름은 "그 밖의 칸" 하나로 묶는다. */
export const FIELD_LABEL: Record<string, string> = {
  title: "제목",
  content_html: "본문",
  excerpt: "요약",
  tags: "태그",
  images: "사진",
  featured_index: "대표 사진",
  caption: "설명 글",
  text: "글",
  image: "사진",
};

export function fieldNames(fields: readonly string[]): string[] {
  const out: string[] = [];
  let other = false;
  for (const f of fields) {
    const name = FIELD_LABEL[f];
    if (!name) other = true;
    else if (!out.includes(name)) out.push(name);
  }
  if (other) out.push("그 밖의 칸");
  return out;
}

export interface ErrorView {
  title: string;
  body: string;
  /** 같은 request_key로 다시 시도하는 단추를 보일지 */
  retry: boolean;
  tone: "error" | "warning";
}

const ERRORS: Record<SourceErrorCode, (e: SourceError) => ErrorView> = {
  ADMIN_ONLY: () => ({ title: "승인된 관리자만 이용할 수 있습니다.", body: "관리자 계정으로 다시 로그인해 주세요.", retry: false, tone: "error" }),
  NOT_FOUND: () => ({ title: "원문을 찾을 수 없습니다.", body: "지워졌거나 주소가 바뀌었습니다. 목록에서 다시 골라 주세요.", retry: false, tone: "error" }),
  VERSION_CONFLICT: () => ({ title: "원문이 그사이 새로 저장됐습니다.", body: "새로 불러온 뒤 다시 해 주세요. 지금 요청은 처리하지 않았습니다.", retry: false, tone: "warning" }),
  CONFLICT: () => ({ title: "이 초안을 다른 곳에서 먼저 고쳤습니다.", body: "새로 불러온 뒤 다시 해 주세요. 지금 요청은 처리하지 않았습니다.", retry: false, tone: "warning" }),
  INVALID_INPUT: () => ({ title: "요청 내용이 올바르지 않습니다.", body: "화면을 새로 연 뒤 다시 해 주세요.", retry: false, tone: "error" }),
  REQUEST_KEY_REUSED: () => ({ title: "같은 저장 요청에 다른 내용이 들어왔습니다.", body: "화면을 새로 연 뒤 다시 저장해 주세요.", retry: false, tone: "error" }),
  TARGET_LOCKED: () => ({ title: "발행 중이거나 끝난 초안은 갱신할 수 없습니다.", body: "초안 내용은 그대로입니다.", retry: false, tone: "warning" }),
  LINK_EXISTS: () => ({ title: "이 글은 이미 다른 원문과 연결돼 있습니다.", body: "연결된 원문에서 이어서 작업해 주세요.", retry: false, tone: "warning" }),
  ARCHIVED: () => ({ title: "보관된 원문은 쓸 수 없습니다.", body: "다른 원문을 고르거나 새 원문으로 시작해 주세요.", retry: false, tone: "warning" }),
  IMAGE_SOURCE_UNSUPPORTED: (e) => ({
    title: e.imageIndex ? `${e.imageIndex}번째 사진은 옮길 수 없습니다.` : "옮길 수 없는 사진이 있습니다.",
    body: "이 사이트 보관함에 올린 사진만 원문에 넣을 수 있습니다. 그 사진을 빼거나 바꾼 뒤 다시 저장해 주세요. 원문은 저장하지 않았습니다.",
    retry: false,
    tone: "error",
  }),
  IMAGE_IMPORT_FAILED: () => ({ title: "사진을 옮기다 멈췄습니다.", body: "원문은 저장하지 않았습니다. 다시 시도하면 이미 옮긴 사진은 건너뛰고 이어서 옮깁니다.", retry: true, tone: "error" }),
  IMAGE_LIMIT: () => ({ title: "사진이 너무 많습니다.", body: "원문은 10장, 쓰레드·인스타 글은 1장, 네이버블로그 글은 10장까지입니다. 줄여서 다시 해 주세요. 저장하지 않았습니다.", retry: false, tone: "warning" }),
  SOURCE_MISMATCH: () => ({ title: "글의 사진이 그사이 바뀌었습니다.", body: "화면을 새로 불러온 뒤 다시 저장해 주세요. 원문은 저장하지 않았습니다.", retry: false, tone: "warning" }),
  IMAGE_CHANGED: () => ({ title: "옮기던 사진이 그사이 바뀌었습니다.", body: "화면을 새로 연 뒤 다시 저장해 주세요. 원문은 저장하지 않았습니다.", retry: false, tone: "warning" }),
  IMAGE_CHOICE_REQUIRED: () => ({ title: "쓸 사진을 골라 주세요.", body: "사진을 고르거나 '사진 없이'를 고른 뒤 다시 만들어 주세요. 아직 만들지 않았습니다.", retry: false, tone: "warning" }),
  IMAGE_COUNT_MISMATCH: () => ({ title: "사진 수가 원문과 맞지 않습니다.", body: "화면을 새로 불러온 뒤 다시 골라 주세요. 아직 만들지 않았습니다.", retry: false, tone: "warning" }),
  ADAPTER_NOT_READY: () => ({ title: "이 채널은 아직 발행 연결이 없습니다.", body: "초안은 저장됩니다. 발행은 연결이 준비된 뒤에 할 수 있습니다.", retry: false, tone: "warning" }),
  UNKNOWN: (e) => ({ title: "처리하지 못했습니다.", body: `잠시 뒤 다시 해 주세요. 계속되면 관리자에게 알려 주세요${e.raw ? `(코드 ${e.raw})` : ""}.`, retry: false, tone: "error" }),
  IMAGE_MISSING: () => ({ title: "그 판의 사진이 이미 정리됐습니다.", body: "이 판으로는 되돌릴 수 없습니다. 초안은 그대로입니다.", retry: false, tone: "warning" }),
  IMAGE_DELETING: () => ({ title: "사진 정리가 도는 중입니다.", body: "잠시 뒤 다시 시도해 주세요. 원문은 저장하지 않았습니다.", retry: true, tone: "warning" }),
};

export function errorView(e: SourceError): ErrorView {
  return ERRORS[e.code](e);
}

const KNOWN_CODES = new Set<string>(Object.keys(ERRORS));

function asVersion(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

/** 서버 오류 코드 문자열 → SourceError. 모르는 코드는 UNKNOWN(원래 코드 보존). */
export function toSourceError(code: unknown, extra?: { image_index?: unknown }): SourceError {
  const c = typeof code === "string" ? code : "";
  if (!KNOWN_CODES.has(c) || c === "UNKNOWN") return { code: "UNKNOWN", raw: c || undefined };
  const idx = asVersion(extra?.image_index);
  return idx && idx > 0 ? { code: c as SourceErrorCode, imageIndex: idx } : { code: c as SourceErrorCode };
}

/**
 * publish_hub_refresh_target 응답(Backend R3 2절) → 화면 상태.
 * NEEDS_CONFIRM은 {code, message, changed_keys, target_version, source_version}. 두 판 번호가 없거나 망가지면 확인 칸을 열지 않고 오류로(확인 없이 덮어쓰지 않게).
 */
export function parseRefreshResponse(raw: unknown): RefreshOutcome {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r.ok === true) {
    // 성공은 {ok, target: publish_hub_target_json, saved_revision}
    const t = (r.target && typeof r.target === "object" ? r.target : {}) as Record<string, unknown>;
    return { kind: "done", targetVersion: asVersion(t.version), sourceVersion: asVersion(t.source_version) };
  }
  if (r.code === "NEEDS_CONFIRM") {
    const t = asVersion(r.target_version);
    const s = asVersion(r.source_version);
    const keys = Array.isArray(r.changed_keys) ? r.changed_keys.filter((k): k is string => typeof k === "string") : [];
    if (t === null || s === null) return { kind: "error", error: { code: "UNKNOWN", raw: "NEEDS_CONFIRM" } };
    return { kind: "confirm", changedKeys: keys, targetVersion: t, sourceVersion: s };
  }
  return { kind: "error", error: toSourceError(r.code, { image_index: r.image_index }) };
}

/** 한국 시각으로 "12월 10일 21:30". 이 PC Node는 TZ를 무시하므로 timeZone을 늘 적는다. */
const DATE_FMT = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function formatUpdatedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return DATE_FMT.format(d);
}

/**
 * 저장 요청 키(계약 2-1 request_key). 실패 뒤 같은 작업을 다시 시도하면 같은 키, 새 작업(성공 뒤·처음)이면 새 키.
 * 같은 키 재시도는 서버가 같은 원문을 돌려주거나 옮긴 사진을 건너뛴다(R2 보완 1).
 */
export function requestKeyFor(previous: string | null | undefined, lastError: SourceError | null | undefined, make: () => string = () => crypto.randomUUID()): string {
  if (previous && lastError && errorView(lastError).retry) return previous;
  return make();
}
