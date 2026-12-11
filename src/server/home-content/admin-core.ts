/**
 * 홈 콘텐츠 관리자 기능 — 순수 판정부(계약 BE-HOME-CONTENT-CONTRACT-20261211-CC-BACKEND-01 §3·§4, migration 20261211160000).
 * - 양식 해석, km 문자열 → 정수 m(부동소수 없음), DB 오류 → 화면 안내 코드, 관리자 화면 자료 해석을 한다.
 * - DB 호출은 deps로 받는다(시험에서 가짜로 바꾼다). 실제 연결은 admin.ts(server-only).
 * - 관리자 확인은 두 번: 서버(로그인 + 승인 + admin 역할) → DB 함수 첫 줄(private.is_distribution_admin()).
 * - 성공은 RPC 응답 모양을 확인한 뒤에만 성공이다. 응답 유실·형식 오류·모르는 오류는 "uncertain".
 */
import { parseKmToMeters, type FormLike } from "@/server/training/admin-core";
import { checkHomeContentInput, HOME_CONTENT_DEFAULTS, HOME_CONTENT_LIMITS, homeTextOk, normalizeHomeFormText, parseHomeContent, type HomeContent, type HomeContentError, type HomeContentInput } from "@/lib/content/home-content";

export const HOME_CONTENT_RPC = {
  save: "home_content_admin_save", // (p_content, p_expected_version, p_reason)
  overview: "home_content_admin_overview", // ()
} as const;

export const HOME_CONTENT_REASON_MAX = 500;

export const HOME_CONTENT_NOTICES = [
  "saved",
  "unchanged",
  "denied",
  "not_ready",
  "uncertain",
  "invalid",
  "too_long",
  "invalid_date",
  "invalid_number",
  "accent_not_found",
  "version_conflict",
  "reason_too_long",
] as const;
export type HomeContentNotice = (typeof HOME_CONTENT_NOTICES)[number];

/** 쉬운 말 안내(Front가 그대로 쓰거나 바꿔 쓸 수 있다). */
export const HOME_CONTENT_NOTICE_TEXT: Record<HomeContentNotice, string> = {
  saved: "저장했습니다. 홈에 바로 반영됩니다.",
  unchanged: "바뀐 내용이 없어 그대로 두었습니다.",
  denied: "승인된 관리자만 할 수 있습니다.",
  not_ready: "저장소 연결이 아직 준비되지 않았습니다.",
  uncertain: "저장됐는지 확인하지 못했습니다. 새로 불러와 확인한 뒤 다시 시도해 주세요.",
  invalid: "입력값을 확인해 주세요.",
  too_long: "비어 있거나 너무 긴 칸이 있습니다. 글자 수와 줄바꿈, 보이지 않는 특수 문자를 확인해 주세요.",
  invalid_date: "출항일은 비워 두거나(미정) 실제 날짜로 입력해 주세요.",
  invalid_number: "숫자 칸은 1 이상의 정수로, 정해진 범위 안에서 입력해 주세요. 하루 거리는 소수점 셋째 자리까지 됩니다.",
  accent_not_found: "강조할 글이 제목 줄 안에 그대로 있어야 합니다.",
  version_conflict: "그 사이 다른 저장이 있었습니다. 새로 불러온 뒤 다시 저장해 주세요.",
  reason_too_long: "사유는 500자 이하로 적어 주세요.",
};

const DB_CODE: Record<string, HomeContentNotice> = {
  FORBIDDEN: "denied",
  VERSION_CONFLICT: "version_conflict",
  REASON_TOO_LONG: "reason_too_long",
  INVALID_SHAPE: "invalid",
  TOO_LONG: "too_long",
  INVALID_DATE: "invalid_date",
  INVALID_NUMBER: "invalid_number",
  ACCENT_NOT_FOUND: "accent_not_found",
};

/** DB 오류 → 안내. 메시지 첫 낱말이 migration 함수의 코드다. 실행 권한 없음(42501)은 거부. 모르는 것은 uncertain. */
export function homeContentNoticeOfDbError(error: unknown): HomeContentNotice {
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
// 양식 정리는 normalizeHomeFormText(공용 글자 목록) 하나로 한다. 저장 값 검사(homeTextOk)와 나눠 둔다(R2).
const str = (v: unknown): string => normalizeHomeFormText(v);
const optional = (v: unknown): string | null => (str(v) === "" ? null : str(v));
const INT = /^\d{1,9}$/;
const int = (v: unknown): number | null => (INT.test(str(v)) ? Number(str(v)) : null);

const ERROR_FIELDS: Record<HomeContentError, (i: HomeContentInput) => string[]> = {
  invalid_shape: () => [],
  too_long: (i) => {
    const L = HOME_CONTENT_LIMITS;
    // 문제 칸 찾기도 저장 값 검사와 같은 함수(homeTextOk)를 쓴다. null(빈 강조·빈 보조 문구)은 문제 아님.
    const bad = (s: string | null, max: number) => s !== null && !homeTextOk(s, max);
    const f: string[] = [];
    if (bad(i.hero.eyebrow, L.eyebrow)) f.push("heroEyebrow");
    if (i.hero.titleLines.some((x) => bad(x, L.titleLine))) f.push("heroTitleLines");
    if (bad(i.hero.titleAccent, L.titleAccent)) f.push("heroTitleAccent");
    if (bad(i.hero.lead, L.lead)) f.push("heroLead");
    if (bad(i.hero.departureLabel, L.departureLabel)) f.push("departureLabel");
    if (bad(i.hero.ctaLabel, L.ctaLabel)) f.push("heroCtaLabel");
    if (bad(i.hero.note, L.note)) f.push("heroNote");
    if (bad(i.metrics.eyebrow, L.metricsEyebrow)) f.push("metricsEyebrow");
    if (bad(i.metrics.title, L.metricsTitle)) f.push("metricsTitle");
    if (bad(i.metrics.journeyPlanScopeLabel, L.journeyPlanScopeLabel)) f.push("journeyPlanScopeLabel");
    return f;
  },
  invalid_date: () => ["departureDate"],
  invalid_number: () => [],
  accent_not_found: () => ["heroTitleAccent"],
};

export type ParsedHomeContentForm =
  | { ok: true; params: { p_content: HomeContentInput; p_expected_version: number; p_reason: string | null } }
  | { ok: false; notice: HomeContentNotice; fields: string[] };
const bad = (notice: HomeContentNotice, ...fields: string[]): ParsedHomeContentForm => ({ ok: false, notice, fields });

/**
 * 저장 양식. 칸 이름은 계약 §3 표와 같다.
 * - 모든 글 칸: 앞뒤의 공용 공백 목록(NBSP·전각 공백·BOM 포함)만 걷어 낸다(normalizeHomeFormText). 가운데 금지 글자는 검사가 막는다.
 * - heroTitleLines: 줄바꿈(\r\n·\n·\r·U+2028·U+2029)으로 나눠 줄마다 같은 정리를 하고 빈 줄은 버린다. 1~4줄.
 * - heroTitleAccent·heroNote: 빈 값이면 null. departureDate: 빈 값이면 "TBD".
 * - heroCtaLabel(R4, 홈 첫 단추 글자): 1~30자, 칸이 있는데 비면 too_long(문제 칸 heroCtaLabel).
 *   양식에 칸 자체가 없으면(fd.get이 null — Front 칸이 붙기 전 화면) 기본값 "최신콘텐츠 보기"로 저장한다.
 *   새 칸이라 그 전에 관리자가 고친 값이 있을 수 없어 덮어쓸 값이 없다.
 * - trainingDailyKm: "38.5"(소수 셋째 자리까지) → 38500. 다른 숫자 칸은 쉼표 없는 정수.
 */
export function parseHomeContentForm(fd: FormLike): ParsedHomeContentForm {
  const version = int(fd.get("expectedVersion"));
  if (version === null || version < 1) return bad("invalid", "expectedVersion");
  const reasonRaw = str(fd.get("reason"));
  if ([...reasonRaw].length > HOME_CONTENT_REASON_MAX) return bad("reason_too_long", "reason");

  const linesRaw = typeof fd.get("heroTitleLines") === "string" ? (fd.get("heroTitleLines") as string) : "";
  const titleLines = linesRaw.split(/\r\n|\n|\r|\u2028|\u2029/u).map((x) => normalizeHomeFormText(x)).filter((x) => x !== "");
  if (titleLines.length < 1 || titleLines.length > 4) return bad("too_long", "heroTitleLines");

  const numberFields: [string, number | null][] = [
    ["trainingDailyKm", parseKmToMeters(fd.get("trainingDailyKm"))],
    ["trainingDays", int(fd.get("trainingDays"))],
    ["journeyPlanKm", int(fd.get("journeyPlanKm"))],
    ["journeySegments", int(fd.get("journeySegments"))],
    ["journeyDaysEstimate", int(fd.get("journeyDaysEstimate"))],
  ];
  const badNumbers = numberFields.filter(([, v]) => v === null).map(([k]) => k);
  if (badNumbers.length) return bad("invalid_number", ...badNumbers);
  const [daily, days, planKm, segments, daysEstimate] = numberFields.map(([, v]) => v as number);

  const input: HomeContentInput = {
    hero: {
      eyebrow: str(fd.get("heroEyebrow")),
      titleLines,
      titleAccent: optional(fd.get("heroTitleAccent")),
      lead: str(fd.get("heroLead")),
      departureLabel: str(fd.get("departureLabel")),
      departureDate: optional(fd.get("departureDate")) ?? "TBD",
      note: optional(fd.get("heroNote")),
      ctaLabel: fd.get("heroCtaLabel") === null ? HOME_CONTENT_DEFAULTS.hero.ctaLabel : str(fd.get("heroCtaLabel")),
    },
    metrics: {
      eyebrow: str(fd.get("metricsEyebrow")),
      title: str(fd.get("metricsTitle")),
      trainingDailyMeters: daily!,
      trainingDays: days!,
      journeyPlanKm: planKm!,
      journeyPlanScopeLabel: str(fd.get("journeyPlanScopeLabel")),
      journeySegments: segments!,
      journeyDaysEstimate: daysEstimate!,
    },
  };
  const err = checkHomeContentInput(input);
  if (err) {
    const notice: HomeContentNotice = err === "invalid_shape" ? "invalid" : err;
    return bad(notice, ...ERROR_FIELDS[err](input));
  }
  return { ok: true, params: { p_content: input, p_expected_version: version, p_reason: reasonRaw === "" ? null : reasonRaw } };
}

// ---------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------
export type HomeContentRpcClient = {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};
export type HomeContentAdminCheck = { ok: true } | { ok: false; reason: "denied" | "not_ready" };
export type HomeContentAdminDeps = {
  resolveAdmin(): Promise<HomeContentAdminCheck>;
  /** 로그인 세션 client(공개 키 + 쿠키). service_role client를 넘기지 않는다. */
  getClient(): Promise<HomeContentRpcClient | null>;
};

export type HomeContentWriteResult = { status: "ok"; changed: boolean; version: number } | { status: "failed"; notice: HomeContentNotice; fields: string[] };

/** 저장: 양식 검사 → 서버 관리자 확인 → RPC 한 번 → 응답 확인. */
export async function runHomeContentSave(deps: HomeContentAdminDeps, parsed: ParsedHomeContentForm): Promise<HomeContentWriteResult> {
  if (!parsed.ok) return { status: "failed", notice: parsed.notice, fields: parsed.fields };
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { status: "failed", notice: admin.reason, fields: [] };
  const client = await deps.getClient();
  if (!client) return { status: "failed", notice: "not_ready", fields: [] };
  let res: { data: unknown; error: unknown };
  try {
    res = await client.rpc(HOME_CONTENT_RPC.save, parsed.params);
  } catch {
    return { status: "failed", notice: "uncertain", fields: [] };
  }
  if (res.error) return { status: "failed", notice: homeContentNoticeOfDbError(res.error), fields: [] };
  const d = res.data as { changed?: unknown; version?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.changed !== "boolean" || !Number.isSafeInteger(d.version) || (d.version as number) < 1) {
    return { status: "failed", notice: "uncertain", fields: [] };
  }
  return { status: "ok", changed: d.changed, version: d.version as number };
}

// ---------------------------------------------------------------------
// 관리자 화면 자료
// ---------------------------------------------------------------------
export type HomeContentEvent = { type: "content_saved"; at: string; byMe: boolean; reason: string | null; changedKeys: string[] };
export type HomeContentAdminData = { content: HomeContent; defaults: HomeContent; version: number; updatedAt: string | null; events: HomeContentEvent[] };
export type HomeContentAdminResult = { status: "ok"; data: HomeContentAdminData } | { status: "denied" | "not_ready" | "error" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const KEY = /^(hero|metrics)\.[A-Za-z]+$/;

/** overview 응답 → 화면 자료. 모양이 하나라도 틀리면 null(화면은 "불러오지 못함"). */
export function parseHomeContentAdminOverview(raw: unknown): HomeContentAdminData | null {
  if (!isObj(raw)) return null;
  const content = parseHomeContent(raw.content);
  if (!content || !Number.isSafeInteger(raw.version) || (raw.version as number) < 1) return null;
  if (!(raw.updatedAt === null || isTime(raw.updatedAt)) || !Array.isArray(raw.events)) return null;
  const events: HomeContentEvent[] = [];
  for (const e of raw.events) {
    if (!isObj(e) || e.type !== "content_saved" || !isTime(e.at) || typeof e.byMe !== "boolean" || !(e.reason === null || typeof e.reason === "string")
      || !Array.isArray(e.changedKeys) || !e.changedKeys.every((k) => typeof k === "string" && KEY.test(k))) return null;
    events.push({ type: "content_saved", at: e.at, byMe: e.byMe, reason: e.reason, changedKeys: [...(e.changedKeys as string[])] });
  }
  return { content, defaults: HOME_CONTENT_DEFAULTS, version: raw.version as number, updatedAt: raw.updatedAt as string | null, events };
}

/** 관리자 화면 읽기. 실패 상태를 짐작해 채우지 않는다. */
export async function loadHomeContentAdmin(deps: HomeContentAdminDeps): Promise<HomeContentAdminResult> {
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { status: admin.reason };
  const client = await deps.getClient();
  if (!client) return { status: "not_ready" };
  try {
    const { data, error } = await client.rpc(HOME_CONTENT_RPC.overview);
    if (error) return { status: homeContentNoticeOfDbError(error) === "denied" ? "denied" : "error" };
    const parsed = parseHomeContentAdminOverview(data);
    return parsed ? { status: "ok", data: parsed } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

// ---------------------------------------------------------------------
// 화면 양식 상태(useActionState). 실패할 때만 돌려준다(성공은 서버 액션이 redirect).
// ---------------------------------------------------------------------
export type HomeContentFormState = { notice: HomeContentNotice | null; fields: string[]; seq: number };
export const INITIAL_HOME_CONTENT_FORM_STATE: HomeContentFormState = { notice: null, fields: [], seq: 0 };
export function homeContentFailureState(r: Extract<HomeContentWriteResult, { status: "failed" }>, prev: HomeContentFormState): HomeContentFormState {
  return { notice: r.notice, fields: r.fields, seq: prev.seq + 1 };
}
