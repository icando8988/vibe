/**
 * HOME-03·08 공개 수치와 훈련 기록 카드 판정.
 * 근거: CMD-VIBE-20261127-02 정정(msg_7defb4fcb3af) — 훈련 38.5km × 1,000일 = 38,500km, 여정 계획 31,929km(별개).
 * Design HOME-03 r2·HOME-08 시안, Front 계약 검토(HOME-08-CONTRACT-FRONT-REVIEW) C1~C7.
 * - 거리는 정수 미터. 훈련 목표와 여정 거리는 이름이 다른 상수다(섞지 않는다).
 * - D+는 응답값이 아니라 요청 시각의 KST 날짜로 계산한다(데이터가 늦어져도 D+는 멈추지 않는다).
 * - 공개 응답 r2(BE-HOME08-ADMIN-MANUAL-CONTRACT-R2 §1.1, Master msg_95fa16f56532, 지금 r2 기준 후보):
 *   입력 시각(updatedAt)은 받지 않고 마지막 입력의 KST 날짜(updatedOn)만 받는다(생활 패턴 노출 방지, Tester R6).
 * - 주인님 결정(2026-11-28): 시작일=1일차, 쉬는 날도 하루 목표에 포함, 여정 31,929km=자전거 구간.
 * - 갱신 지연(주인님 확정 36시간, 36:00 정각은 정상, 초과는 늦음)은 r2부터 DB 공개 함수가 판정해 stale 참거짓으로 준다.
 *   여기서는 다시 계산하지 않고(입력 시각이 없다) 그 값을 그대로 쓴다. 날짜와 맞지 않는 조합만 잘못된 응답으로 거절한다.
 * - 시작일 미정은 "TBD"(자리 표시, 계산 없음).
 * - 출처(주인님 결정 2026-12-02, BE-HOME08-ADMIN-MANUAL-CONTRACT §8·Q6): 관리자 직접 입력 기록 `admin_manual`.
 *   계약 표기는 "관리자 입력 기록 기준"이고, 카드 끝줄은 뒤에 "… 기준" 날짜가 붙어 "기준"이 겹치므로 짧은 표기 "관리자 입력 기록"을 쓴다.
 *   예전 값 `self_record`는 운영에서 쓰인 적이 없어 받지 않는다(카드 숨김). Strava 단계에서 `strava`와 그 표기를 더한다.
 *   공개 함수(training_public_snapshot)와 같은 배포에 묶는다: 한쪽만 나가면 카드가 숨는다(닫힌 쪽 실패).
 */
import { kstDateKey } from "@/lib/domain/departure-countdown";

export const TRAINING_DAILY_METERS = 38_500;
export const TRAINING_DAYS = 1_000;
export const TRAINING_GOAL_METERS = 38_500_000;
/** 여정 계획 거리 — 자전거 구간만(배·비행기 제외). 주인님 결정 2026-11-28. */
export const JOURNEY_PLAN_KM = 31_929;
export const JOURNEY_PLAN_SCOPE_LABEL = "자전거 구간";
export const JOURNEY_SEGMENTS = 13;

export type TrainingToday = { date: string; kind: "distance"; meters: number } | { date: string; kind: "rest" };
export type TrainingPublicSource = {
  approvedAt: string;
  trainingStartDate: string; // "YYYY-MM-DD" 또는 "TBD"
  totalMeters: number;
  today: TrainingToday | null;
  updatedOn: string; // 마지막 입력의 KST 날짜 "YYYY-MM-DD"(r2)
  stale: boolean; // DB가 판정한 36시간 초과 여부(r2)
  source: "admin_manual";
} | null;

/** 주인님 결정(2026-11-28): 시작일 = 1일차. */
export const TRAINING_FIRST_DAY = 1;
/** 주인님 결정(2026-11-28): 쉬는 날도 하루 목표에 포함한다 → 계획 누적 = 하루 목표 × 경과 일수(1일차부터). */
export const TRAINING_REST_DAYS_COUNT = true;
/** 날짜 미정 자리 표시(주인님 지시 2026-11-28). 데이터에는 "TBD". */
import { DEPARTURE_DATE_TBD, DEPARTURE_DATE_TBD_LABEL } from "@/lib/domain/departure-countdown";
/** 자리 표시는 저장소 출항일 상수 하나를 함께 쓴다(값 "TBD" / "202X년 xx월 xx일", 한 곳 관리). */
export const DATE_TBD = DEPARTURE_DATE_TBD;
export const PLACEHOLDER_DATE_LABEL = DEPARTURE_DATE_TBD_LABEL;

/** 주인님 결정(2026-11-28 "갱신 늦음 기준은 36시간으로 확정해"): 마지막 갱신 뒤 36시간을 넘으면(36:00 정각은 아직 정상) 갱신 늦음. 경과 시간이라 시간대와 무관하다. */
export const TRAINING_STALE_AFTER_HOURS = 36;
/**
 * r2 날짜와 늦음 조합 검사(DB 판정과 날짜가 서로 맞는지). 36시간 기준에서 나온 값이다.
 * - 늦음(36시간 초과)이면 마지막 입력일은 오늘(KST)보다 하루 이상 앞이다: 오늘 0시에 입력해도 지금까지 24시간이 안 된다.
 * - 정상이면 마지막 입력일은 이틀 안이다: 그제 23:59에 입력해도 오늘 11:59에 36시간이 찬다.
 */
const STALE_MIN_LAG_DAYS = 1;
const FRESH_MAX_LAG_DAYS = 2;

export type TrainingCard = {
  dplus: number | null; // 시작일 미정이면 null(숨김)
  startLabel: string; // "2026년 12월 1일 시작" 또는 "202X년 xx월 xx일 시작"
  todayGoalLabel: string; // "오늘 목표 38.5km"(쉬는 날 포함)
  paceLabel: string | null; // "120.0km 더 달림" / "400.0km 덜 달림" / "계획과 같음", 시작일 미정이면 null
  totalLabel: string; // "12,480.0km"
  goalLabel: string; // "38,500km"
  percentLabel: string; // "32.4%"
  barRatio: number; // 0~1, 장식 막대
  today: { kind: "distance"; label: string } | { kind: "rest" } | { kind: "unconfirmed" };
  updatedDateLabel: string; // "2027. 1. 15. 기준"
  stale: boolean;
  sourceLabel: string; // 계약 표기 "관리자 입력 기록 기준"
  sourceShortLabel: string; // 카드 끝줄용 "관리자 입력 기록"(Q6: 뒤의 "… 기준" 날짜와 겹침 방지)
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
type TrainingSourceKey = NonNullable<TrainingPublicSource>["source"];
const SOURCE_LABEL: Record<TrainingSourceKey, { full: string; short: string }> = {
  admin_manual: { full: "관리자 입력 기록 기준", short: "관리자 입력 기록" },
};
/** 목록에 있는 출처만 받는다. `in`은 원형 사슬의 이름(toString 등)도 참으로 보므로 자기 속성만 본다. */
const isSource = (v: unknown): v is TrainingSourceKey => typeof v === "string" && Object.prototype.hasOwnProperty.call(SOURCE_LABEL, v);
const kmFmt = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat("ko-KR");

/** 실제 달력 날짜면 일 번호(UTC 자정/하루), 아니면 null. */
function dayNumber(iso: unknown): number | null {
  if (typeof iso !== "string") return null;
  const m = ISO_DATE.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const b = new Date(ms);
  if (b.getUTCFullYear() !== y || b.getUTCMonth() !== mo - 1 || b.getUTCDate() !== d) return null;
  return ms / 86_400_000;
}

const isMeters = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** km 소수 1자리, 내림(반올림으로 실적을 부풀리지 않는다). */
function kmLabel(meters: number): string {
  return `${kmFmt.format(Math.floor(meters / 100) / 10)}km`;
}

/** 표시할 수 없으면 null → 카드를 그리지 않는다(승인 실적 없음·형식 오류·미래 값). */
export function trainingCard(src: TrainingPublicSource, now: Date): TrainingCard | null {
  if (!src || Number.isNaN(now.getTime())) return null;
  const todayN = dayNumber(kstDateKey(now));
  const tbd = src.trainingStartDate === DATE_TBD;
  const startN = tbd ? null : dayNumber(src.trainingStartDate);
  const approvedN = dayNumber(src.approvedAt);
  if (approvedN === null || todayN === null) return null;
  // Master 결정 T4(2026-11-28): 승인일이 요청 시각의 KST 날짜보다 뒤(미래)면 그리지 않는다(fail closed). 같은 날 승인은 유효.
  if (approvedN > todayN) return null;
  if (!tbd && (startN === null || startN > todayN)) return null;
  if (!isMeters(src.totalMeters) || !isSource(src.source)) return null;
  // r2: 마지막 입력 날짜(KST). 형식 오류이거나 요청 시각의 KST 오늘보다 뒤(미래)면 그리지 않는다.
  const updatedN = dayNumber(src.updatedOn);
  if (updatedN === null || updatedN > todayN) return null;
  // r2: 늦음 여부는 DB 판정값을 그대로 쓴다. 참거짓이 아니면(누락·잘못된 형식) 그리지 않는다.
  if (typeof src.stale !== "boolean") return null;
  const stale = src.stale;
  const lag = todayN - updatedN;
  if (stale ? lag < STALE_MIN_LAG_DAYS : lag > FRESH_MAX_LAG_DAYS) return null;
  // T3(주인님 결정 msg_e36937f1eaf3, 계약 r3 §8.1): 갱신마다 승인한다. 승인일이 마지막 입력의 KST 날짜보다 앞이면 그 갱신은 미승인이라 그리지 않는다. 같은 날 승인은 유효.
  if (approvedN < updatedN) return null;

  let today: TrainingCard["today"] = { kind: "unconfirmed" };
  const t = src.today;
  if (t && !stale && dayNumber(t.date) === todayN) {
    if (t.kind === "rest") today = { kind: "rest" };
    else if (t.kind === "distance" && isMeters(t.meters)) today = { kind: "distance", label: kmLabel(t.meters) };
  }

  const ratio = Math.min(1, src.totalMeters / TRAINING_GOAL_METERS);
  const percent = Math.floor(ratio * 1000) / 10; // 내림 소수 1자리: 완주 전 100.0% 방지
  const [uy, um, ud] = src.updatedOn.split("-").map(Number);

  let dplus: number | null = null;
  let startLabel = `${PLACEHOLDER_DATE_LABEL} 시작`;
  let paceLabel: string | null = null;
  if (startN !== null) {
    dplus = todayN - startN + TRAINING_FIRST_DAY;
    const [sy, sm, sd] = src.trainingStartDate.split("-").map(Number);
    startLabel = `${sy}년 ${sm}월 ${sd}일 시작`;
    // 쉬는 날도 하루 목표에 포함: 오늘까지 계획 누적 = 하루 목표 × 일차(최대 1,000일)
    const planned = Math.min(dplus, TRAINING_DAYS) * TRAINING_DAILY_METERS;
    const diff = src.totalMeters - planned;
    paceLabel = diff === 0 ? "계획과 같음" : `${kmLabel(Math.abs(diff))} ${diff > 0 ? "더" : "덜"} 달림`;
  }
  return {
    dplus,
    startLabel,
    todayGoalLabel: `오늘 목표 ${kmLabel(TRAINING_DAILY_METERS)}`,
    paceLabel,
    totalLabel: kmLabel(src.totalMeters),
    goalLabel: `${intFmt.format(TRAINING_GOAL_METERS / 1000)}km`,
    percentLabel: `${percent.toFixed(1)}%`,
    barRatio: ratio,
    today,
    updatedDateLabel: `${uy}. ${um}. ${ud}. 기준`,
    stale,
    sourceLabel: SOURCE_LABEL[src.source].full,
    sourceShortLabel: SOURCE_LABEL[src.source].short,
  };
}
