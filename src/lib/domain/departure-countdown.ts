/**
 * HOME-02 출항일 표시 규칙(Design HOME-A-DESIGN-20261122 §4.2).
 * 한국 표준시(Asia/Seoul) 달력 날짜끼리의 차이로 판정한다. 시각(시·분)은 쓰지 않는다.
 * - 이전: "부산항 출항까지 N일"(D-N 병기 가능)
 * - 당일: "오늘 부산항에서 출항합니다"
 * - 이후: "출항한 지 N일"(D+N과 같은 수). 출항 다음 날이 1일이다. 출항 뒤 여정 문구는 HOME-17에서 다시 정한다.
 * - 날짜 미승인·형식 오류: null → 호출부는 출항일 줄을 그리지 않는다.
 * - 날짜 미정(데이터 값 "TBD", 주인님 결정 2026-11-28): 날짜로 읽지 않고 계산하지 않는다.
 *   화면에는 글자 "202X년 xx월 xx일"만 보이고 D-N·D+·남은 일수·버튼은 없다(departureDateDisplay).
 * 화면 연결은 출항일·문구 승인 뒤 별도 작업이다.
 */

export const DEPARTURE_TIME_ZONE = "Asia/Seoul";

export type DepartureState =
  | { kind: "before"; days: number }
  | { kind: "today" }
  | { kind: "after"; days: number };

export type DepartureLine = { main: string; badge: string; dateLabel: string };

/** 출항일이 아직 정해지지 않았음을 나타내는 데이터 값. */
export const DEPARTURE_DATE_TBD = "TBD";
/** 미정 날짜의 화면 글자(자리 표시). <time>으로 감싸지 않고 숨은 글 "(미정)"을 붙인다. */
export const DEPARTURE_DATE_TBD_LABEL = "202X년 xx월 xx일";

/** 날짜 글자 표시: 미정이면 자리 표시 글자, 확정이면 날짜 글자. */
export type DepartureDateDisplay = { kind: "tbd"; text: string } | { kind: "confirmed"; text: string };

/** 데이터 값이 미정(TBD)인가. 정확히 "TBD"만 미정으로 본다. */
export function isDepartureDateTbd(departureDate: string | null | undefined): boolean {
  return departureDate === DEPARTURE_DATE_TBD;
}

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const kstParts = new Intl.DateTimeFormat("en-CA", { timeZone: DEPARTURE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** 실제 달력에 있는 YYYY-MM-DD만 UTC 자정 밀리초로 바꾼다. 아니면 null. */
function calendarDayMs(iso: string): number | null {
  const m = ISO_DATE.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms;
}

/** 주어진 순간의 한국 달력 날짜(YYYY-MM-DD). */
export function kstDateKey(now: Date): string {
  const p = Object.fromEntries(kstParts.formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** 승인된 출항일(YYYY-MM-DD)과 현재 순간으로 상태를 판정한다. 미승인·형식 오류·잘못된 시각이면 null. */
export function departureState(departureDate: string | null | undefined, now: Date): DepartureState | null {
  if (!departureDate || isDepartureDateTbd(departureDate) || Number.isNaN(now.getTime())) return null;
  const target = calendarDayMs(departureDate);
  const today = calendarDayMs(kstDateKey(now));
  if (target === null || today === null) return null;
  const diff = Math.round((target - today) / DAY_MS);
  if (diff > 0) return { kind: "before", days: diff };
  if (diff === 0) return { kind: "today" };
  return { kind: "after", days: -diff };
}

/** "2029년 3월 15일" — 날짜 자체는 시간대 변환 없이 그대로 읽는다. */
export function departureDateLabel(departureDate: string): string | null {
  if (isDepartureDateTbd(departureDate)) return null;
  const m = ISO_DATE.exec(departureDate);
  if (!m || calendarDayMs(departureDate) === null) return null;
  return `${Number(m[1])}년 ${Number(m[2])}월 ${Number(m[3])}일`;
}

/** 날짜 글자만 필요한 곳(정적 안내 페이지 등)용. 미정이면 자리 표시 글자만 주고 계산·배지는 없다. 값 없음·형식 오류는 null. */
export function departureDateDisplay(departureDate: string | null | undefined): DepartureDateDisplay | null {
  if (isDepartureDateTbd(departureDate)) return { kind: "tbd", text: DEPARTURE_DATE_TBD_LABEL };
  const label = departureDate ? departureDateLabel(departureDate) : null;
  return label ? { kind: "confirmed", text: label } : null;
}

const nf = new Intl.NumberFormat("ko-KR");

/** 출항일 줄 문구. 미승인·형식 오류·미정(TBD)이면 null(줄·배지를 그리지 않는다). */
export function departureLine(departureDate: string | null | undefined, now: Date): DepartureLine | null {
  const state = departureState(departureDate, now);
  const label = departureDate ? departureDateLabel(departureDate) : null;
  if (!state || !label) return null;
  if (state.kind === "before") return { main: `부산항 출항까지 ${nf.format(state.days)}일`, badge: `D-${state.days}`, dateLabel: `${label} 출항 예정(계획)` };
  if (state.kind === "today") return { main: "오늘 부산항에서 출항합니다", badge: "D-DAY", dateLabel: `${label} 출항` };
  return { main: `출항한 지 ${nf.format(state.days)}일`, badge: `D+${state.days}`, dateLabel: `${label} 출항` };
}
