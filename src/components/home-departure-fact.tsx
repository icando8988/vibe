import { isDepartureDateTbd, DEPARTURE_DATE_TBD_LABEL } from '../lib/domain/departure-countdown';

/**
 * HOME-02 홈 히어로 출항일 칸. `ds-hero-photo-facts`(dl) 안의 한 칸(div)을 그린다.
 * 근거: 작업 HOME-02-HOME-DEPARTURE-IMPLEMENT-20261128(계획 6·배정 16), Design 문구 검토(칸 제목 "부산항 출항 예정일").
 * - 미정(데이터 값 "TBD", 주인님 결정 2026-11-28): 자리 표시 글자 "202X년 xx월 xx일"과 숨은 "(미정)"만 보인다.
 *   남은 일수·D-N/D+·배지·<time>은 없다(/about과 같은 표기).
 * - 그 밖의 값(확정일·값 없음·형식 오류): 기존 칸 "일정 · 출발일 미정"을 그대로 그린다.
 *   확정일 표시(남은 일수·날짜 줄)는 확정 출항일이 승인된 뒤 별도 작업에서 정한다.
 */
export function HomeDepartureFact({ departureDate }: { departureDate: string | null | undefined }) {
  if (isDepartureDateTbd(departureDate)) {
    return (
      <div>
        <dt>부산항 출항 예정일</dt>
        <dd>
          <span className="ds-date-tbd">{DEPARTURE_DATE_TBD_LABEL}</span>
          <span className="ds-visually-hidden">(미정)</span>
        </dd>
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
