import { isDepartureDateTbd, DEPARTURE_DATE_TBD_LABEL } from '../lib/domain/departure-countdown';

/** HOME-CONTENT r1 기본 칸 제목(관리자가 바꾸지 않았을 때). */
export const HOME_DEPARTURE_DEFAULT_LABEL = '부산항 출항 예정일';

/** 달력에 있는 YYYY-MM-DD면 "2029년 3월 15일", 아니면 null. */
export function departureDateText(v: string | null | undefined): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

/**
 * HOME-02 홈 히어로 출항일 칸. `ds-hero-photo-facts`(dl) 안의 한 칸(div)을 그린다.
 * 근거: 작업 HOME-02-HOME-DEPARTURE-IMPLEMENT-20261128(계획 6·배정 16), Design 문구 검토(칸 제목 "부산항 출항 예정일").
 * - 미정(데이터 값 "TBD", 주인님 결정 2026-11-28): 자리 표시 글자 "202X년 xx월 xx일"과 숨은 "(미정)"만 보인다.
 *   남은 일수·D-N/D+·배지는 없다(/about과 같은 표기).
 * - 확정일(HOME-CONTENT r1, 관리자가 /admin/home-content에서 날짜를 저장, 12-11 Claude-back 요청): 칸 제목 + <time>"2029년 3월 15일"</time>.
 *   남은 일수·D-N/D+·배지는 여전히 없다.
 * - 칸 제목은 관리자가 고친 값(label)이다. 넘기지 않으면 기본 "부산항 출항 예정일".
 * - 그 밖의 값(값 없음·형식 오류·달력에 없는 날): 기존 칸 "일정 · 출발일 미정"을 그대로 그린다.
 */
export function HomeDepartureFact({ departureDate, label = HOME_DEPARTURE_DEFAULT_LABEL }: { departureDate: string | null | undefined; label?: string }) {
  if (isDepartureDateTbd(departureDate)) {
    return (
      <div>
        <dt>{label}</dt>
        <dd>
          <span className="ds-date-tbd">{DEPARTURE_DATE_TBD_LABEL}</span>
          <span className="ds-visually-hidden">(미정)</span>
        </dd>
      </div>
    );
  }
  const text = departureDateText(departureDate);
  if (text) {
    return (
      <div>
        <dt>{label}</dt>
        <dd><time dateTime={departureDate as string}>{text}</time></dd>
      </div>
    );
  }
  return (
    <div>
      <dt>일정</dt>
      <dd>출발일 미정</dd>
    </div>
  );
}
