/**
 * HOME-08 훈련 기록 관리자 기능 — 순수 판정부(B2, BE-HOME08-ADMIN-MANUAL-CONTRACT §4·§5·§7, B1 migration 20261202000000).
 * - 양식 해석, km 문자열 → 정수 m(부동소수 없음), DB 오류 → 화면 안내 코드, 관리자 화면 자료 해석을 한다.
 * - DB 호출은 deps로 받는다(시험에서 가짜로 바꾼다). 실제 연결은 admin.ts(server-only)가 맡는다.
 * - 관리자 확인은 두 번 한다: 서버(승인된 관리자 역할) → DB 함수 첫 줄(private.is_distribution_admin()).
 * - 성공은 RPC 응답 모양을 확인한 뒤에만 성공이다. 응답 유실·형식 오류·모르는 오류는 "uncertain"(저장 여부 확인 필요).
 */
import { kstDateKey } from "@/lib/domain/departure-countdown";

// ---------------------------------------------------------------------
// RPC 이름과 인수(B1 migration과 글자 그대로 같다)
// ---------------------------------------------------------------------
export const TRAINING_RPC = {
  setEntry: "training_admin_set_entry", // (p_date, p_kind, p_meters, p_expected_seq, p_reason)
  clearEntry: "training_admin_clear_entry", // (p_date, p_expected_seq, p_reason)
  setStartDate: "training_admin_set_start_date", // (p_date, p_expected_version, p_reason)
  approve: "training_admin_approve", // (p_snapshot_id, p_expected_digest, p_reason)
  reject: "training_admin_reject", // (p_snapshot_id, p_reason)
  withdraw: "training_admin_withdraw", // (p_reason)
  republish: "training_admin_republish", // (p_reason)
  overview: "training_admin_overview", // (p_days)
} as const;

export const TRAINING_MAX_METERS = 400_000; // 주인님 결정 Q3(하루 400km)
export const TRAINING_REASON_MAX = 500; // DB char_length 한도와 같음(코드포인트 기준)
export const TRAINING_OVERVIEW_DAYS = 62;

// ---------------------------------------------------------------------
// 화면 안내 코드
// ---------------------------------------------------------------------
export const TRAINING_NOTICES = [
  "saved",
  "unchanged",
  "denied",
  "not_ready",
  "uncertain",
  "invalid",
  "invalid_date",
  "future_date",
  "before_start_date",
  "invalid_distance",
  "invalid_kind",
  "reason_required",
  "reason_too_long",
  "confirm_required",
  "entry_changed",
  "version_conflict",
  "superseded",
  "start_date_changed",
  "digest_mismatch",
  "not_pending",
  "no_entries",
  "source_not_active",
  "approval_before_update",
  "blocked",
] as const;
export type TrainingNotice = (typeof TRAINING_NOTICES)[number];

/** 쉬운 말 안내(Front가 그대로 쓰거나 바꿔 쓸 수 있다). */
export const TRAINING_NOTICE_TEXT: Record<TrainingNotice, string> = {
  saved: "저장했습니다. 승인해야 홈에 반영됩니다.",
  unchanged: "바뀐 내용이 없어 그대로 두었습니다.",
  denied: "승인된 관리자만 할 수 있습니다.",
  not_ready: "저장소 연결이 아직 준비되지 않았습니다.",
  uncertain: "저장됐는지 확인하지 못했습니다. 새로 불러와 확인한 뒤 다시 시도해 주세요.",
  invalid: "입력값을 확인해 주세요.",
  invalid_date: "날짜를 확인해 주세요.",
  future_date: "오늘 이후 날짜는 입력할 수 없습니다.",
  before_start_date: "훈련 시작일 이전 날짜는 입력할 수 없습니다.",
  invalid_distance: "거리는 0보다 크고 400km 이하로, 소수점 셋째 자리까지 입력해 주세요.",
  invalid_kind: "거리 또는 쉬는 날 중 하나를 골라 주세요.",
  reason_required: "사유를 적어 주세요.",
  reason_too_long: "사유는 500자 이하로 적어 주세요.",
  confirm_required: "확인 칸을 체크해 주세요.",
  entry_changed: "그 사이 이 날짜 기록이 바뀌었습니다. 새로 불러온 뒤 다시 입력해 주세요.",
  version_conflict: "그 사이 시작일이 바뀌었습니다. 새로 불러온 뒤 다시 저장해 주세요.",
  superseded: "더 새로운 승인 대기본이 있습니다. 새로 불러온 뒤 최신 내용을 승인해 주세요.",
  start_date_changed: "시작일이 바뀌어 이 승인 대기본은 승인할 수 없습니다.",
  digest_mismatch: "화면에 보이던 내용과 승인 대기본이 다릅니다. 새로 불러와 다시 확인해 주세요.",
  not_pending: "이미 처리된 승인 대기본입니다.",
  no_entries: "입력한 기록이 없어 다시 공개할 수 없습니다. 기록을 먼저 입력해 주세요.",
  source_not_active: "지금은 관리자 입력 기록을 쓸 수 없는 상태입니다.",
  approval_before_update: "승인 시각이 기록 시각보다 앞서 승인할 수 없습니다.",
  blocked: "처리 방법이 정해지지 않은 기록이 있어 승인할 수 없습니다.",
};

const DB_CODE: Record<string, TrainingNotice> = {
  FORBIDDEN: "denied",
  INVALID_DATE: "invalid_date",
  FUTURE_DATE: "future_date",
  BEFORE_START_DATE: "before_start_date",
  INVALID_METERS: "invalid_distance",
  INVALID_SHAPE: "invalid_kind",
  REASON_REQUIRED: "reason_required",
  REASON_TOO_LONG: "reason_too_long",
  ENTRY_CHANGED: "entry_changed",
  VERSION_CONFLICT: "version_conflict",
  SUPERSEDED: "superseded",
  START_DATE_CHANGED: "start_date_changed",
  DIGEST_MISMATCH: "digest_mismatch",
  NOT_PENDING: "not_pending",
  NO_ENTRIES: "no_entries",
  SOURCE_NOT_ACTIVE: "source_not_active",
  APPROVAL_BEFORE_UPDATE: "approval_before_update",
  BLOCKED_UNDECIDED: "blocked",
};

/** DB 오류 → 안내. 메시지 첫 낱말이 B1 함수의 코드다. 실행 권한 없음(42501)은 거부. 모르는 것은 uncertain. */
export function trainingNoticeOfDbError(error: unknown): TrainingNotice {
  if (typeof error !== "object" || error === null) return "uncertain";
  const e = error as { code?: unknown; message?: unknown };
  const head = typeof e.message === "string" ? (e.message.trim().split(/[:\s]/)[0] ?? "") : "";
  const mapped = head && Object.prototype.hasOwnProperty.call(DB_CODE, head) ? DB_CODE[head] : undefined;
  if (mapped) return mapped;
  if (e.code === "42501") return "denied";
  return "uncertain";
}

// ---------------------------------------------------------------------
// 양식 해석
// ---------------------------------------------------------------------
export type FormLike = { get(name: string): unknown };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST = /^[0-9a-f]{64}$/;
const KM = /^(\d{1,3})(?:\.(\d{1,3}))?$/;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** 실제 달력 날짜(YYYY-MM-DD)면 그대로, 아니면 null. */
export function parseIsoDate(v: unknown): string | null {
  const s = str(v);
  const m = DATE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const b = new Date(Date.UTC(y, mo - 1, d));
  return b.getUTCFullYear() === y && b.getUTCMonth() === mo - 1 && b.getUTCDate() === d ? s : null;
}

/** "38.5" → 38500. 문자열 그대로 자리 계산(부동소수 없음). 0, 400km 초과, 소수 4자리 이상, 부호·지수·쉼표는 null. */
export function parseKmToMeters(v: unknown): number | null {
  const m = KM.exec(str(v));
  if (!m) return null;
  const meters = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  return meters >= 1 && meters <= TRAINING_MAX_METERS ? meters : null;
}

/** 빈 값이면 null(입력 없던 날·첫 입력), 아니면 양의 정수. 형식이 틀리면 undefined. */
function parseSeq(v: unknown): number | null | undefined {
  const s = str(v);
  if (s === "") return null;
  if (!/^\d{1,15}$/.test(s)) return undefined;
  const n = Number(s);
  return n >= 1 ? n : undefined;
}

/** 사유: 앞뒤 공백 제거, 빈 값은 null, 500자(코드포인트) 초과는 too_long. */
function parseReason(v: unknown): { ok: true; value: string | null } | { ok: false } {
  const s = str(v);
  if (s === "") return { ok: true, value: null };
  return [...s].length <= TRAINING_REASON_MAX ? { ok: true, value: s } : { ok: false };
}

export type ParsedForm<P> = { ok: true; params: P } | { ok: false; notice: TrainingNotice; fields: string[] };
const bad = <P>(notice: TrainingNotice, ...fields: string[]): ParsedForm<P> => ({ ok: false, notice, fields });

/**
 * 날짜 기록 넣기·고치기. 양식: date, kind("distance"|"rest"), km(거리일 때), expectedSeq(입력 없던 날은 빈 값), reason(선택).
 * 오늘(KST) 이후 날짜는 서버에서 먼저 막는다. 최종 판단(시작일 이전 등)은 DB가 한다.
 */
export function parseSetEntryForm(fd: FormLike, now: Date): ParsedForm<{ p_date: string; p_kind: "distance" | "rest"; p_meters: number | null; p_expected_seq: number | null; p_reason: string | null }> {
  const date = parseIsoDate(fd.get("date"));
  if (!date) return bad("invalid_date", "date");
  if (date > kstDateKey(now)) return bad("future_date", "date");
  const kind = str(fd.get("kind"));
  if (kind !== "distance" && kind !== "rest") return bad("invalid_kind", "kind");
  let meters: number | null = null;
  if (kind === "distance") {
    meters = parseKmToMeters(fd.get("km"));
    if (meters === null) return bad("invalid_distance", "km");
  } else if (str(fd.get("km")) !== "") {
    return bad("invalid_kind", "km");
  }
  const seq = parseSeq(fd.get("expectedSeq"));
  if (seq === undefined) return bad("invalid", "expectedSeq");
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  return { ok: true, params: { p_date: date, p_kind: kind, p_meters: meters, p_expected_seq: seq, p_reason: reason.value } };
}

/** 날짜 기록 지우기. 양식: date, expectedSeq(필수), reason(필수). */
export function parseClearEntryForm(fd: FormLike): ParsedForm<{ p_date: string; p_expected_seq: number; p_reason: string }> {
  const date = parseIsoDate(fd.get("date"));
  if (!date) return bad("invalid_date", "date");
  const seq = parseSeq(fd.get("expectedSeq"));
  if (seq === undefined || seq === null) return bad("invalid", "expectedSeq");
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  if (reason.value === null) return bad("reason_required", "reason");
  return { ok: true, params: { p_date: date, p_expected_seq: seq, p_reason: reason.value } };
}

/** 시작일. 양식: startDate(빈 값 = 미정 TBD), expectedVersion(필수), reason(선택). */
export function parseStartDateForm(fd: FormLike, now: Date): ParsedForm<{ p_date: string | null; p_expected_version: number; p_reason: string | null }> {
  const raw = str(fd.get("startDate"));
  let date: string | null = null;
  if (raw !== "") {
    date = parseIsoDate(raw);
    if (!date) return bad("invalid_date", "startDate");
    if (date > kstDateKey(now)) return bad("future_date", "startDate");
  }
  const version = parseSeq(fd.get("expectedVersion"));
  if (version === undefined || version === null) return bad("invalid", "expectedVersion");
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  return { ok: true, params: { p_date: date, p_expected_version: version, p_reason: reason.value } };
}

/** 승인. 양식: snapshotId, digest(화면이 받은 값), confirmApprove="on"(필수), reason(선택). */
export function parseApproveForm(fd: FormLike): ParsedForm<{ p_snapshot_id: string; p_expected_digest: string; p_reason: string | null }> {
  const id = str(fd.get("snapshotId"));
  if (!UUID.test(id)) return bad("invalid", "snapshotId");
  const digest = str(fd.get("digest"));
  if (!DIGEST.test(digest)) return bad("invalid", "digest");
  if (fd.get("confirmApprove") !== "on") return bad("confirm_required", "confirmApprove");
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  return { ok: true, params: { p_snapshot_id: id.toLowerCase(), p_expected_digest: digest, p_reason: reason.value } };
}

/** 반려. 양식: snapshotId, reason(필수). */
export function parseRejectForm(fd: FormLike): ParsedForm<{ p_snapshot_id: string; p_reason: string }> {
  const id = str(fd.get("snapshotId"));
  if (!UUID.test(id)) return bad("invalid", "snapshotId");
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  if (reason.value === null) return bad("reason_required", "reason");
  return { ok: true, params: { p_snapshot_id: id.toLowerCase(), p_reason: reason.value } };
}

/** 공개 중단. 양식: reason(필수), confirmWithdraw="on"(필수). */
export function parseWithdrawForm(fd: FormLike): ParsedForm<{ p_reason: string }> {
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  if (reason.value === null) return bad("reason_required", "reason");
  if (fd.get("confirmWithdraw") !== "on") return bad("confirm_required", "confirmWithdraw");
  return { ok: true, params: { p_reason: reason.value } };
}

/** 다시 공개 요청(새 승인 대기본 만들기). 양식: reason(선택). */
export function parseRepublishForm(fd: FormLike): ParsedForm<{ p_reason: string | null }> {
  const reason = parseReason(fd.get("reason"));
  if (!reason.ok) return bad("reason_too_long", "reason");
  return { ok: true, params: { p_reason: reason.value } };
}

// ---------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------
export type TrainingRpcClient = {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};
export type AdminCheck = { ok: true } | { ok: false; reason: "denied" | "not_ready" };
export type TrainingAdminDeps = {
  /** 서버 쪽 확인: 로그인 + 승인(approved) + admin 역할. */
  resolveAdmin(): Promise<AdminCheck>;
  /** 로그인 세션 client(공개 키 + 쿠키). service_role client를 넘기지 않는다. */
  getClient(): Promise<TrainingRpcClient | null>;
};

export type TrainingWriteResult = { status: "ok"; changed: boolean } | { status: "failed"; notice: TrainingNotice; fields: string[] };

/** 쓰기 공통: 양식 검사 → 서버 관리자 확인 → RPC 한 번 → 응답 확인. */
export async function runTrainingWrite<P extends Record<string, unknown>>(
  deps: TrainingAdminDeps,
  fn: (typeof TRAINING_RPC)[keyof typeof TRAINING_RPC],
  parsed: ParsedForm<P>,
): Promise<TrainingWriteResult> {
  if (!parsed.ok) return { status: "failed", notice: parsed.notice, fields: parsed.fields };
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { status: "failed", notice: admin.reason, fields: [] };
  const client = await deps.getClient();
  if (!client) return { status: "failed", notice: "not_ready", fields: [] };
  let res: { data: unknown; error: unknown };
  try {
    res = await client.rpc(fn, parsed.params);
  } catch {
    return { status: "failed", notice: "uncertain", fields: [] };
  }
  if (res.error) return { status: "failed", notice: trainingNoticeOfDbError(res.error), fields: [] };
  const d = res.data as { changed?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.changed !== "boolean") return { status: "failed", notice: "uncertain", fields: [] };
  return { status: "ok", changed: d.changed };
}

// ---------------------------------------------------------------------
// 관리자 화면 자료(overview)
// ---------------------------------------------------------------------
export type TrainingContent = {
  trainingStartDate: string; // "YYYY-MM-DD" | "TBD"
  totalMeters: number;
  today: { date: string; kind: "distance"; meters: number } | { date: string; kind: "rest" } | null;
  updatedAt: string; // ISO UTC
  source: "admin_manual";
};
export type TrainingEntry = { date: string; seq: number; action: "set" | "clear"; kind: "distance" | "rest" | null; meters: number | null };
export type TrainingEvent = { type: string; at: string; byMe: boolean; reason: string | null; date: string | null };
export type TrainingAdminOverview = {
  today: string; // KST 오늘(DB 기준)
  settings: { trainingStartDate: string | null; activeSource: "admin_manual"; version: number };
  approved: { id: string; approvedAt: string; content: TrainingContent } | null;
  pending: { id: string; digest: string; createdFrom: "manual_entry" | "start_date" | "republish"; blockedReason: string | null; content: TrainingContent } | null;
  entries: TrainingEntry[]; // 날짜 내림차순, 최근 62일의 날짜별 현재 값
  events: TrainingEvent[]; // 최근 30개, 입력자 id 없음
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isDate = (v: unknown): v is string => typeof v === "string" && parseIsoDate(v) === v;
const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const EVENT_TYPES = new Set(["entry_set", "entry_clear", "start_date_set", "snapshot_created", "snapshot_approved", "snapshot_rejected", "snapshot_withdrawn", "snapshot_superseded"]);

function parseContent(v: unknown): TrainingContent | null {
  if (!isObj(v)) return null;
  const { trainingStartDate, totalMeters, updatedAt, source } = v;
  if (!(trainingStartDate === "TBD" || isDate(trainingStartDate)) || !isInt(totalMeters) || !isTime(updatedAt) || source !== "admin_manual") return null;
  let today: TrainingContent["today"];
  if (v.today === null) today = null;
  else if (isObj(v.today) && isDate(v.today.date) && v.today.kind === "rest") today = { date: v.today.date, kind: "rest" };
  else if (isObj(v.today) && isDate(v.today.date) && v.today.kind === "distance" && isInt(v.today.meters)) today = { date: v.today.date, kind: "distance", meters: v.today.meters };
  else return null;
  return { trainingStartDate: trainingStartDate as string, totalMeters, today, updatedAt, source };
}

/** overview 응답 → 화면 자료. 모양이 하나라도 틀리면 null(화면은 "불러오지 못함"). */
export function parseTrainingAdminOverview(raw: unknown): TrainingAdminOverview | null {
  if (!isObj(raw) || !isDate(raw.today) || !isObj(raw.settings)) return null;
  const s = raw.settings;
  if (!(s.trainingStartDate === null || isDate(s.trainingStartDate)) || s.activeSource !== "admin_manual" || !isInt(s.version, 1)) return null;

  let approved: TrainingAdminOverview["approved"] = null;
  if (raw.approved !== null) {
    const a = raw.approved;
    const content = isObj(a) ? parseContent(a.content) : null;
    if (!isObj(a) || typeof a.id !== "string" || !UUID.test(a.id) || !isTime(a.approvedAt) || !content) return null;
    approved = { id: a.id, approvedAt: a.approvedAt, content };
  }
  let pending: TrainingAdminOverview["pending"] = null;
  if (raw.pending !== null) {
    const p = raw.pending;
    const content = isObj(p) ? parseContent(p.content) : null;
    if (!isObj(p) || typeof p.id !== "string" || !UUID.test(p.id) || typeof p.digest !== "string" || !DIGEST.test(p.digest)
      || !(p.createdFrom === "manual_entry" || p.createdFrom === "start_date" || p.createdFrom === "republish")
      || !(p.blockedReason === null || typeof p.blockedReason === "string") || !content) return null;
    pending = { id: p.id, digest: p.digest, createdFrom: p.createdFrom, blockedReason: p.blockedReason, content };
  }
  if (!Array.isArray(raw.entries) || !Array.isArray(raw.events)) return null;
  const entries: TrainingEntry[] = [];
  for (const e of raw.entries) {
    if (!isObj(e) || !isDate(e.date) || !isInt(e.seq, 1)) return null;
    if (e.action === "set" && (e.kind === "rest" && e.meters === null || e.kind === "distance" && isInt(e.meters, 1))) {
      entries.push({ date: e.date, seq: e.seq, action: "set", kind: e.kind, meters: e.meters as number | null });
    } else if (e.action === "clear" && e.kind === null && e.meters === null) {
      entries.push({ date: e.date, seq: e.seq, action: "clear", kind: null, meters: null });
    } else return null;
  }
  const events: TrainingEvent[] = [];
  for (const e of raw.events) {
    if (!isObj(e) || typeof e.type !== "string" || !EVENT_TYPES.has(e.type) || !isTime(e.at) || typeof e.byMe !== "boolean"
      || !(e.reason === null || typeof e.reason === "string")) return null;
    const date = isObj(e.detail) && isDate(e.detail.date) ? e.detail.date : null;
    events.push({ type: e.type, at: e.at, byMe: e.byMe, reason: e.reason, date });
  }
  return { today: raw.today, settings: { trainingStartDate: s.trainingStartDate as string | null, activeSource: "admin_manual", version: s.version }, approved, pending, entries, events };
}

export type TrainingOverviewResult = { status: "ok"; data: TrainingAdminOverview } | { status: "denied" | "not_ready" | "error" };

/** 관리자 화면 읽기. 실패 상태를 짐작해 채우지 않는다. */
export async function loadTrainingAdminOverview(deps: TrainingAdminDeps): Promise<TrainingOverviewResult> {
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { status: admin.reason };
  const client = await deps.getClient();
  if (!client) return { status: "not_ready" };
  try {
    const { data, error } = await client.rpc(TRAINING_RPC.overview, { p_days: TRAINING_OVERVIEW_DAYS });
    if (error) return { status: trainingNoticeOfDbError(error) === "denied" ? "denied" : "error" };
    const parsed = parseTrainingAdminOverview(data);
    return parsed ? { status: "ok", data: parsed } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

// ---------------------------------------------------------------------
// 화면 양식 상태(useActionState). 실패할 때만 돌려준다(성공은 서버 액션이 redirect).
// ---------------------------------------------------------------------
export type TrainingFormState = { notice: TrainingNotice | null; fields: string[]; seq: number };
export const INITIAL_TRAINING_FORM_STATE: TrainingFormState = { notice: null, fields: [], seq: 0 };
export function trainingFailureState(r: Extract<TrainingWriteResult, { status: "failed" }>, prev: TrainingFormState): TrainingFormState {
  return { notice: r.notice, fields: r.fields, seq: prev.seq + 1 };
}
