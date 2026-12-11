/**
 * 홈 화면 문구·수치 관리 — 화면 글과 값 변환(순수 함수, 시험 대상).
 * 칸 이름은 Backend parseHomeContentForm(계약 r1 §3)과 같다. 숫자 판정 규칙도 그쪽과 맞춘다(미리보기용, 최종 판정은 서버).
 */
import { departureDateText } from "@/components/home-departure-fact";
import { DEPARTURE_DATE_TBD_LABEL } from "@/lib/domain/departure-countdown";
import { HOME_CONTENT_LIMITS, type HomeContent } from "@/lib/content/home-content";
import { HOME_CONTENT_NOTICE_TEXT, type HomeContentNotice } from "@/server/home-content/admin-core";

/** 양식 칸 값(모두 글자). 출항일 미정은 departureTbd로 따로 둔다. */
export type HomeContentFormValues = {
  heroEyebrow: string;
  heroTitleLines: string;
  heroTitleAccent: string;
  heroLead: string;
  departureLabel: string;
  departureTbd: boolean;
  departureDate: string;
  heroNote: string;
  heroCtaLabel: string;
  metricsEyebrow: string;
  metricsTitle: string;
  trainingDailyKm: string;
  trainingDays: string;
  journeyPlanKm: string;
  journeyPlanScopeLabel: string;
  journeySegments: string;
  journeyDaysEstimate: string;
};

/** 미터 정수 → "38.5"(끝 0 없앰). */
export function metersToKmText(m: number): string {
  const whole = Math.floor(m / 1000);
  const frac = String(m % 1000).padStart(3, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

export function formValuesOf(c: HomeContent): HomeContentFormValues {
  const tbd = c.hero.departureDate === "TBD";
  return {
    heroEyebrow: c.hero.eyebrow,
    heroTitleLines: c.hero.titleLines.join("\n"),
    heroTitleAccent: c.hero.titleAccent ?? "",
    heroLead: c.hero.lead,
    departureLabel: c.hero.departureLabel,
    departureTbd: tbd,
    departureDate: tbd ? "" : c.hero.departureDate,
    heroNote: c.hero.note ?? "",
    heroCtaLabel: c.hero.ctaLabel,
    metricsEyebrow: c.metrics.eyebrow,
    metricsTitle: c.metrics.title,
    trainingDailyKm: metersToKmText(c.metrics.trainingDailyMeters),
    trainingDays: String(c.metrics.trainingDays),
    journeyPlanKm: String(c.metrics.journeyPlanKm),
    journeyPlanScopeLabel: c.metrics.journeyPlanScopeLabel,
    journeySegments: String(c.metrics.journeySegments),
    journeyDaysEstimate: String(c.metrics.journeyDaysEstimate),
  };
}

export function sameFormValues(a: HomeContentFormValues, b: HomeContentFormValues): boolean {
  return (Object.keys(a) as (keyof HomeContentFormValues)[]).every((k) => a[k] === b[k]);
}

const nf = new Intl.NumberFormat("ko-KR");
const KM = /^(\d{1,3})(?:\.(\d{1,3}))?$/;
const INT = /^\d{1,9}$/;

/** "38.5" → 38500(소수 셋째 자리까지, 서버와 같은 규칙). 아니면 null. */
export function kmTextToMeters(v: string): number | null {
  const m = KM.exec(v.trim());
  if (!m) return null;
  const meters = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  return meters >= 1 && meters <= HOME_CONTENT_LIMITS.trainingDailyMeters ? meters : null;
}
function intIn(v: string, max: number): number | null {
  const t = v.trim();
  if (!INT.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= max ? n : null;
}

/** 자동 계산 목표 거리 한 줄(읽기 전용). 하루 거리·일수가 올바르지 않으면 계산하지 않는다. */
export function goalPreview(dailyKm: string, days: string): string {
  const m = kmTextToMeters(dailyKm);
  const d = intIn(days, HOME_CONTENT_LIMITS.trainingDays);
  if (m === null || d === null) return "자동 계산 목표 거리: 하루 거리와 일수를 올바르게 넣으면 계산됩니다.";
  return `자동 계산 목표 거리: ${nf.format((m * d) / 1000)}km (하루 ${nf.format(m / 1000)}km × ${nf.format(d)}일)`;
}

/** 홈 출항일 표시 한 줄. */
export function departurePreview(tbd: boolean, date: string): string {
  if (tbd) return `홈 표시: ${DEPARTURE_DATE_TBD_LABEL} (미정)`;
  const t = departureDateText(date);
  return t ? `홈 표시: ${t}` : "홈 표시: 날짜를 고르거나 '미정'에 체크해 주세요.";
}

/** 숫자 칸 홈 표시 한 줄(예: "홈 표시: 31,929km"). */
export function numberPreview(v: string, max: number, unit: string, pre = ""): string {
  const n = intIn(v, max);
  return n === null ? `홈 표시: 1 이상 ${nf.format(max)} 이하 정수를 넣어 주세요.` : `홈 표시: ${pre}${nf.format(n)}${unit}`;
}

/** 저장 뒤 주소의 ?notice= 값 → 위쪽 안내 글. saved|unchanged만 받는다. */
export function homeContentPageNotice(v: string | string[] | undefined): string | null {
  if (v === "saved") return "저장했습니다. 공개 홈에 바로 반영됩니다.";
  if (v === "unchanged") return HOME_CONTENT_NOTICE_TEXT.unchanged;
  return null;
}

/** 저장 실패 안내(양식 안 위쪽). 입력값은 그대로 남는다는 말을 덧붙인다. */
export function homeContentFailureText(n: HomeContentNotice): string {
  return `${HOME_CONTENT_NOTICE_TEXT[n]} 입력한 내용은 그대로 남아 있습니다.`;
}

/** 칸 이름 → 사람이 읽는 이름(오류 요약·최근 저장 기록). */
export const HOME_CONTENT_FIELD_LABEL: Record<string, string> = {
  heroEyebrow: "상단 라벨",
  heroTitleLines: "큰 제목",
  heroTitleAccent: "강조할 글",
  heroLead: "소개 문구",
  departureLabel: "출항일 칸 제목",
  departureDate: "출항 예정일",
  heroNote: "보조 안내 문구",
  heroCtaLabel: "최신콘텐츠 버튼 문구",
  metricsEyebrow: "구역 라벨",
  metricsTitle: "구역 제목",
  trainingDailyKm: "하루 거리",
  trainingDays: "훈련 일수",
  journeyPlanKm: "여정 계획 거리",
  journeyPlanScopeLabel: "범위 이름",
  journeySegments: "나눠 달릴 구간",
  journeyDaysEstimate: "예상 기간",
  reason: "저장 사유",
};

/** 저장 기록의 바뀐 칸 키(hero.eyebrow 등) → 이름. */
const EVENT_KEY_LABEL: Record<string, string> = {
  "hero.eyebrow": "상단 라벨",
  "hero.titleLines": "큰 제목",
  "hero.titleAccent": "강조할 글",
  "hero.lead": "소개 문구",
  "hero.departureLabel": "출항일 칸 제목",
  "hero.departureDate": "출항 예정일",
  "hero.note": "보조 안내 문구",
  "hero.ctaLabel": "최신콘텐츠 버튼 문구",
  "metrics.eyebrow": "구역 라벨",
  "metrics.title": "구역 제목",
  "metrics.trainingDailyMeters": "하루 거리",
  "metrics.trainingDays": "훈련 일수",
  "metrics.journeyPlanKm": "여정 계획 거리",
  "metrics.journeyPlanScopeLabel": "범위 이름",
  "metrics.journeySegments": "나눠 달릴 구간",
  "metrics.journeyDaysEstimate": "예상 기간",
};
export function changedKeysText(keys: readonly string[]): string {
  return keys.length ? keys.map((k) => EVENT_KEY_LABEL[k] ?? "기타").join(", ") : "바뀐 칸 없음";
}

/** ISO 시각 → "2026.12.11 14:05"(한국 시각). */
export function kstStamp(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
