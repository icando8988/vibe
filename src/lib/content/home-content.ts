/**
 * 홈 콘텐츠(히어로 + 도전 수치 구역 글·숫자) — 계약 BE-HOME-CONTENT-CONTRACT-20261211-CC-BACKEND-01 r1.
 * - 관리자가 /admin/home-content에서 고치고, 홈은 DB 공개 함수 public.home_content_public() 값을 쓴다.
 * - HOME_CONTENT_DEFAULTS는 2026-12-11 main c01110c 홈 화면과 글자 하나까지 같다. migration 20261211160000의 기본 행과도 같다.
 *   DB를 못 읽거나 모양이 틀리면 홈은 이 기본값으로 그린다(지금 홈과 똑같이 보임).
 * - 검사 규칙은 DB private.home_content_check와 같다(글 길이는 코드포인트 수, 앞뒤 공백·제어 문자 금지).
 * - 훈련 목표 거리(trainingGoalMeters)는 저장하지 않고 하루 × 일수로 계산한 읽기 전용 값이다.
 * - R4(2026-12-12, 계약 BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01 4절): hero.ctaLabel(홈 첫 단추 글자) 추가.
 *   DB(migration 20261212100100)는 옛 7개 키·새 8개 키 둘 다 받고, 저장은 늘 8개 키로 한다.
 *   읽을 때(parseHomeContent) ctaLabel이 없으면 기본값을 채우고, 안내문(note)이 옛 기본값과 글자 하나까지 같으면 새 기본값으로 바꿔 읽는다
 *   (글 목록이 /latest-content로 옮겨져 "아래에"가 틀려졌기 때문, Master msg_058ed3ae5818). 관리자가 고친 안내문은 그대로.
 */

export type HomeContent = {
  hero: {
    eyebrow: string;
    titleLines: string[];
    titleAccent: string | null;
    lead: string;
    departureLabel: string;
    departureDate: string; // "TBD" | "YYYY-MM-DD"
    note: string | null;
    ctaLabel: string;
  };
  metrics: {
    eyebrow: string;
    title: string;
    trainingDailyMeters: number;
    trainingDays: number;
    trainingGoalMeters: number;
    journeyPlanKm: number;
    journeyPlanScopeLabel: string;
    journeySegments: number;
    journeyDaysEstimate: number;
  };
};

/** 저장할 때 보내는 모양(trainingGoalMeters 없음). */
export type HomeContentInput = { hero: HomeContent["hero"]; metrics: Omit<HomeContent["metrics"], "trainingGoalMeters"> };

export const HOME_CONTENT_LIMITS = {
  eyebrow: 60,
  titleLine: 40,
  titleLines: 4,
  titleAccent: 40,
  lead: 300,
  departureLabel: 40,
  note: 200,
  ctaLabel: 30,
  metricsEyebrow: 40,
  metricsTitle: 80,
  journeyPlanScopeLabel: 20,
  trainingDailyMeters: 400_000,
  trainingDays: 10_000,
  journeyPlanKm: 100_000,
  journeySegments: 200,
  journeyDaysEstimate: 5_000,
} as const;

export const HOME_CONTENT_DEFAULTS: HomeContent = Object.freeze({
  hero: Object.freeze({
    eyebrow: "Wonderful_Odyssey",
    titleLines: Object.freeze(["고희에 떠나는 원더풀 오디세이,", "페달로 지구 한 바퀴를 잇다"]) as unknown as string[],
    titleAccent: "페달",
    lead: "1,000일의 매일 38.5km 훈련을 거쳐 70세에 시작하는 자전거 세계일주. 지구별여행자 원민철이 두 바퀴로 대륙과 마을을 잇는 400일의 여정을 블로그·Threads·Instagram에 기록합니다.",
    departureLabel: "부산항 출항 예정일",
    departureDate: "2029-03-15",
    note: "게시가 확인된 글과 채널별 준비 상태는 최신콘텐츠에서 확인할 수 있습니다. 구독·신청 기능은 없습니다.",
    ctaLabel: "최신콘텐츠 보기",
  }),
  metrics: Object.freeze({
    eyebrow: "숫자로 보는 도전",
    title: "출항 전에는 훈련으로, 출항 뒤에는 길 위에서",
    trainingDailyMeters: 38_500,
    trainingDays: 1_000,
    trainingGoalMeters: 38_500_000,
    journeyPlanKm: 31_929,
    journeyPlanScopeLabel: "자전거 구간",
    journeySegments: 13,
    journeyDaysEstimate: 400,
  }),
}) as HomeContent;

/** 20261211160000 기본 행의 안내문(글 목록이 홈 아래에 있던 때). 저장 값이 이것과 똑같으면 읽을 때 새 기본값으로 바꾼다. */
export const HOME_CONTENT_LEGACY_NOTE = "게시가 확인된 글만 아래에 모아 보여드리고, 채널별 준비 상태도 함께 안내합니다. 구독·신청 기능은 없습니다.";

export type HomeContentError = "invalid_shape" | "too_long" | "invalid_date" | "invalid_number" | "accent_not_found";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]) => {
  const k = Object.keys(o).sort();
  const want = [...keys].sort();
  return k.length === want.length && k.every((x, i) => x === want[i]);
};
/*
 * 글 규칙(R2, 독립 검수 msg_865f87a19512): JS trim()·SQL btrim()에 기대지 않고 글자 목록을 직접 적는다.
 * DB migration 20261211160000의 private.home_content_text_ok와 글자 하나까지 같은 목록이다(시험이 SQL 원문과 대조).
 * - 금지 글자(어디든): C0 제어(U+0000~001F), DEL·C1(U+007F~009F), 줄 구분 U+2028·U+2029, BOM U+FEFF.
 * - 앞뒤 공백(맨 앞·맨 끝만 금지): U+0009~000D, U+0020, U+00A0(NBSP), U+1680, U+2000~200A, U+2028, U+2029, U+202F, U+205F, U+3000(전각), U+FEFF.
 *   가운데의 NBSP·전각 공백은 허용한다. 폭 없는 공백(U+200B)은 공백으로 보지 않는다(양쪽 같음).
 */
export const HOME_TEXT_FORBIDDEN_CLASS = "\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\ufeff";
export const HOME_TEXT_EDGE_WS_CLASS = "\\u0009-\\u000d\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff";
const FORBIDDEN = new RegExp(`[${HOME_TEXT_FORBIDDEN_CLASS}]`, "u");
const EDGE_WS = new RegExp(`^[${HOME_TEXT_EDGE_WS_CLASS}]|[${HOME_TEXT_EDGE_WS_CLASS}]$`, "u");
const EDGE_WS_RUN = new RegExp(`^[${HOME_TEXT_EDGE_WS_CLASS}]+|[${HOME_TEXT_EDGE_WS_CLASS}]+$`, "gu");
const len = (s: string) => [...s].length;

/** 저장 값 검사(다듬지 않는다): 앞뒤 공백 없음, 금지 글자 없음, 글자(코드포인트) 수 1~max. */
export function homeTextOk(v: unknown, max: number): v is string {
  return typeof v === "string" && !FORBIDDEN.test(v) && !EDGE_WS.test(v) && len(v) >= 1 && len(v) <= max;
}

/** 양식 정리(검사 아님): 앞뒤의 같은 공백 목록을 걷어 낸다. 가운데 글자는 그대로 두고, 금지 글자가 남으면 검사가 막는다. */
export function normalizeHomeFormText(v: unknown): string {
  return typeof v === "string" ? v.replace(EDGE_WS_RUN, "") : "";
}
const intOk = (v: unknown, max: number): v is number => Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= max;

/** "TBD" 또는 달력에 있는 YYYY-MM-DD(2000년 이후). */
export function homeDateOk(v: unknown): v is string {
  if (v === "TBD") return true;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && Number(v.slice(0, 4)) >= 2000;
}

const HERO_KEYS = ["ctaLabel", "departureDate", "departureLabel", "eyebrow", "lead", "note", "titleAccent", "titleLines"] as const;
const INPUT_METRIC_KEYS = ["eyebrow", "journeyDaysEstimate", "journeyPlanKm", "journeyPlanScopeLabel", "journeySegments", "title", "trainingDailyMeters", "trainingDays"] as const;

/** 저장 모양 검사(DB private.home_content_check와 같은 순서·같은 코드). 맞으면 null. */
export function checkHomeContentInput(raw: unknown): HomeContentError | null {
  if (!isObj(raw) || !sameKeys(raw, ["hero", "metrics"])) return "invalid_shape";
  const h = raw.hero;
  const m = raw.metrics;
  if (!isObj(h) || !isObj(m) || !sameKeys(h, HERO_KEYS) || !sameKeys(m, INPUT_METRIC_KEYS)) return "invalid_shape";
  const lines = h.titleLines;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > HOME_CONTENT_LIMITS.titleLines || !lines.every((x) => typeof x === "string")) return "invalid_shape";
  if (!(h.titleAccent === null || typeof h.titleAccent === "string") || !(h.note === null || typeof h.note === "string")) return "invalid_shape";
  if ([h.eyebrow, h.lead, h.departureLabel, h.ctaLabel, m.eyebrow, m.title, m.journeyPlanScopeLabel].some((x) => typeof x !== "string")) return "invalid_shape";
  const L = HOME_CONTENT_LIMITS;
  if (!homeTextOk(h.eyebrow, L.eyebrow)) return "too_long";
  if (!lines.every((x) => homeTextOk(x, L.titleLine))) return "too_long";
  if (typeof h.titleAccent === "string" && !homeTextOk(h.titleAccent, L.titleAccent)) return "too_long";
  if (!homeTextOk(h.lead, L.lead) || !homeTextOk(h.departureLabel, L.departureLabel)) return "too_long";
  if (!homeTextOk(h.ctaLabel, L.ctaLabel)) return "too_long";
  if (typeof h.note === "string" && !homeTextOk(h.note, L.note)) return "too_long";
  if (!homeTextOk(m.eyebrow, L.metricsEyebrow) || !homeTextOk(m.title, L.metricsTitle) || !homeTextOk(m.journeyPlanScopeLabel, L.journeyPlanScopeLabel)) return "too_long";
  if (!homeDateOk(h.departureDate)) return "invalid_date";
  if (!(intOk(m.trainingDailyMeters, L.trainingDailyMeters) && intOk(m.trainingDays, L.trainingDays) && intOk(m.journeyPlanKm, L.journeyPlanKm)
    && intOk(m.journeySegments, L.journeySegments) && intOk(m.journeyDaysEstimate, L.journeyDaysEstimate))) return "invalid_number";
  if (typeof h.titleAccent === "string" && !(lines as string[]).some((x) => x.includes(h.titleAccent as string))) return "accent_not_found";
  return null;
}

/** 옛 저장 자료 올리기: ctaLabel 없으면 기본값, 안내문이 옛 기본값과 같으면 새 기본값. 다른 키·값은 그대로(검사는 뒤에서). */
function upgradeHero(hero: unknown): unknown {
  if (!isObj(hero)) return hero;
  const out: Record<string, unknown> = { ...hero };
  if (!Object.prototype.hasOwnProperty.call(hero, "ctaLabel")) out.ctaLabel = HOME_CONTENT_DEFAULTS.hero.ctaLabel;
  if (hero.note === HOME_CONTENT_LEGACY_NOTE) out.note = HOME_CONTENT_DEFAULTS.hero.note;
  return out;
}

/** 공개 모양(trainingGoalMeters 포함) → HomeContent. 키를 새로 골라 담는다. 하나라도 틀리면 null. 옛 저장 자료는 upgradeHero로 올려 읽는다. */
export function parseHomeContent(raw: unknown): HomeContent | null {
  if (!isObj(raw) || !isObj(raw.metrics)) return null;
  const { trainingGoalMeters, ...rest } = raw.metrics;
  const input = { hero: upgradeHero(raw.hero), metrics: rest };
  if (checkHomeContentInput(input) !== null) return null;
  const h = input.hero as HomeContent["hero"];
  const m = rest as Omit<HomeContent["metrics"], "trainingGoalMeters">;
  if (trainingGoalMeters !== m.trainingDailyMeters * m.trainingDays) return null;
  return {
    hero: { eyebrow: h.eyebrow, titleLines: [...h.titleLines], titleAccent: h.titleAccent, lead: h.lead, departureLabel: h.departureLabel, departureDate: h.departureDate, note: h.note, ctaLabel: h.ctaLabel },
    metrics: {
      eyebrow: m.eyebrow, title: m.title, trainingDailyMeters: m.trainingDailyMeters, trainingDays: m.trainingDays, trainingGoalMeters: trainingGoalMeters as number,
      journeyPlanKm: m.journeyPlanKm, journeyPlanScopeLabel: m.journeyPlanScopeLabel, journeySegments: m.journeySegments, journeyDaysEstimate: m.journeyDaysEstimate,
    },
  };
}
