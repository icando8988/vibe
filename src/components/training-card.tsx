/**
 * HOME-08 공개 훈련 기록 카드(화면만, 데이터 조회 없음). VIBE-HOME08-UI-REBASE(Master msg_c28e183faf9f).
 * 근거
 * - Design HOME-08-TRAINING-STATES-DESIGN-20261130-CC-DESIGN-01 §1(구조·읽는 순서), §2(상태별 표시), §3-3(문구), §4(마크업 요지·ds-train* 클래스)
 * - Design 보충 msg_b664815d4838 ①: 보이는 D+는 aria-hidden, 낭독은 "훈련 N일째" 한 번만
 * - Design 카드 폭 보완 HOME-08-TRAINING-CARD-WIDTH-DESIGN §2-2: 누적 단위 km는 ds-train-unit으로 따로,
 *   계획 대비는 숫자+단위만 줄바꿈 없이 묶고 "더/덜 달림"은 다음 줄로 갈 수 있게 한다.
 * - Design 홈 배치 사전 검토(DESIGN-HOME08-CARD-PLACEMENT-PREFLIGHT): 홈 구역 h2 아래 카드 h3. 첫 화면의 출항 예정일과
 *   같은 날짜로 읽히지 않도록 카드 날짜는 "훈련 시작"으로 적는다(Master 결정).
 * 재기반에서 바뀐 점
 * - 데이터 파일(training-public.ts)은 이번 범위가 아니다. 카드는 아래 화면용 자료(TrainingCardView)만 받고,
 *   승인된 본인 기록을 이 모양으로 바꿔 넘기는 일은 별도 데이터 관문에서 한다.
 * - 바깥 홈 구역이 이름 있는 section이므로 카드 뼈대는 div다(같은 이름 구역이 겹쳐 두 번 안내되지 않게).
 * - 현재 CSS에 .ds-nowrap이 없어 계획 대비 숫자 묶음은 인라인 white-space: nowrap으로 낸다(HOME-10과 같은 방식).
 * 규칙
 * - card가 null이면 아무것도 그리지 않는다(승인 전·철회 뒤·형식 오류·미래 승인일).
 * - 상태는 글로 구분한다(색 단독 아님). 진행 막대는 장식(aria-hidden), 값은 끝줄 달성률 글로 있다.
 * - 날짜는 <time dateTime>에 날짜만 넣는다(시각 비노출). "기준"은 <time> 밖에 두어 날짜 덩어리만 묶는다.
 * - 구분점 앞 공백은 &nbsp;(줄 첫머리 "·" 방지, 보이지 않는 글자 금지).
 * - 링크·버튼이 없어 Tab 초점이 생기지 않는다.
 * - 진행 막대 최소 폭(Design HOME-08-CARD-A11Y-POLISH ②): barRatio > 0이면 min-width 4px. 0km는 0 그대로.
 * - 시작일 미정: 목표 줄을 "연동 후 누적 · 목표 38,500km"로 합치고 계획 대비 칸과 D+를 그리지 않는다(Master 안 A).
 */

/** 카드가 그리는 값. 모두 표시용 글이며 계산은 데이터 쪽에서 끝낸다. 합성 예시는 시험 파일에만 둔다. */
export type TrainingCardView = {
  /** 훈련 일차(시작일 = 1일차). 시작일 미정이면 null */
  dplus: number | null;
  /** "2026년 12월 1일" 또는 자리 표시 "202X년 xx월 xx일". 카드는 뒤에 "훈련 시작"을 붙인다 */
  startDateLabel: string;
  /** "38.5km"(하루 목표, 쉬는 날 포함) */
  dailyGoalLabel: string;
  /** 계획 대비. 시작일 미정이면 null(칸 없음) */
  pace: { kind: 'same' } | { kind: 'diff'; amountLabel: string; word: '더 달림' | '덜 달림' } | null;
  /** "12,480.0"(단위 km는 화면에서 따로 작게) */
  totalNumberLabel: string;
  /** 시작일 미정이면 "연동 후 누적", 확정이면 null */
  totalScopeLabel: '연동 후 누적' | null;
  /** "38,500km" */
  goalLabel: string;
  /** "32.4%" */
  percentLabel: string;
  /** 0~1, 장식 막대 */
  barRatio: number;
  today: { kind: 'distance'; label: string } | { kind: 'rest' } | { kind: 'unconfirmed' };
  /** "2027. 1. 15." */
  updatedDateText: string;
  /** "2027-01-15"(날짜만) */
  updatedDateIso: string;
  stale: boolean;
  /** "본인 기록" */
  sourceLabel: string;
};

/** 막대 폭 비율: 숫자가 아니거나 범위를 벗어나면 0~1로 맞춘다(장식이 칸 밖으로 나가지 않게). */
function clampRatio(r: number): number {
  return Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0;
}

/** headingLevel: 홈은 '출항 전 · 천 일 훈련' 묶음(h3) 안이라 4(h4), 다른 곳은 3(기본). */
export function TrainingCard({ card, titleId = 'training-card-title', headingLevel = 3 }: { card: TrainingCardView | null; titleId?: string; headingLevel?: 3 | 4 }) {
  if (!card) return null;
  const Heading = headingLevel === 4 ? 'h4' : 'h3';
  const dplus = card.dplus === null ? null : card.dplus.toLocaleString('ko-KR');
  const ratio = clampRatio(card.barRatio);
  const updated = <time dateTime={card.updatedDateIso}>{card.updatedDateText}</time>;

  return (
    <div className="ds-train">
      <div className="ds-train-head">
        <Heading id={titleId}>훈련 기록</Heading>
        {dplus === null ? null : (
          <span className="ds-train-dplus">
            <span aria-hidden="true">D+{dplus}</span>
            <span className="ds-visually-hidden">훈련 {dplus}일째</span>
          </span>
        )}
      </div>
      <p className="ds-train-start">{card.startDateLabel} 훈련 시작</p>
      {card.stale ? (
        <p className="ds-train-stale">
          기록 갱신이 늦어지고 있습니다. 아래 수치는 {updated} 기준입니다.
        </p>
      ) : null}
      <p className="ds-train-total">
        <span className="ds-train-num">
          {card.totalNumberLabel}
          <span className="ds-train-unit">km</span>
        </span>
        <span className="ds-train-goal">
          {card.totalScopeLabel === null ? null : <>{card.totalScopeLabel}&nbsp;· </>}목표 {card.goalLabel}
        </span>
      </p>
      <div className="ds-train-bar" aria-hidden="true">
        <span style={{ width: `${(ratio * 100).toFixed(1)}%`, ...(ratio > 0 ? { minWidth: '4px' } : null) }} />
      </div>
      <dl className="ds-train-grid">
        <div>
          <dt>오늘</dt>
          {card.today.kind === 'distance' ? (
            <dd>{card.today.label}</dd>
          ) : card.today.kind === 'rest' ? (
            <dd>쉬는 날</dd>
          ) : (
            <dd className="is-quiet">확인 중</dd>
          )}
        </div>
        {card.pace === null ? null : (
          <div>
            <dt>계획 대비</dt>
            {card.pace.kind === 'same' ? (
              <dd>계획과 같음</dd>
            ) : (
              <dd>
                <span style={{ whiteSpace: 'nowrap' }}>{card.pace.amountLabel}</span>
                {` ${card.pace.word}`}
              </dd>
            )}
          </div>
        )}
        <div>
          <dt>하루 목표</dt>
          <dd>{card.dailyGoalLabel}</dd>
        </div>
      </dl>
      <p className="ds-train-note">
        달성률 {card.percentLabel}&nbsp;· {card.sourceLabel}&nbsp;· {updated} 기준&nbsp;· 하루 목표는 쉬는 날도 포함합니다
      </p>
    </div>
  );
}
