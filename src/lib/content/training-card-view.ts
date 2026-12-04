/**
 * HOME-08 홈 카드 연결(F3 후보): 공개 snapshot 7개 필드(r2: updatedOn, stale) → 판정(trainingCard) → 카드 화면 자료(TrainingCardView).
 * 근거: BE-HOME08-ADMIN-MANUAL-CONTRACT-20261202 §4.5(공개 함수 반환 6개 필드), §8·Q6(끝줄 짧은 표기), §10(상태별), §11 F3.
 * - 입력은 공개 함수 `training_public_snapshot()`이 주는 승인 7개 필드뿐이다(r2, 입력 시각 없음). 입력 이력, 입력자, 사유, 이벤트는 받지 않는다.
 * - 계산은 trainingCard() 한 곳에서만 한다. 여기서는 그 결과 글을 카드 칸으로 나누기만 하고,
 *   글 모양이 예상과 하나라도 다르면 null(카드 숨김, 닫힌 쪽 실패)이다.
 * - 끝줄 출처는 sourceShortLabel "관리자 입력 기록"(뒤의 "… 기준" 날짜와 "기준"이 겹치지 않게).
 * - 오늘 입력이 없으면(today: null) 판정이 "확인 중"(unconfirmed)을 낸다. 쉬는 날로 바꾸지 않는다(Q4).
 */
import type { TrainingCardView } from "@/components/training-card";
import { PLACEHOLDER_DATE_LABEL, trainingCard, type TrainingPublicSource } from "@/lib/content/training-public";

const START = /^(.+) 시작$/;
const DAILY = /^오늘 목표 (\d[\d,]*\.\dkm)$/;
const PACE = /^(\d[\d,]*\.\dkm) (더|덜) 달림$/;
const TOTAL = /^(\d[\d,]*\.\d)km$/;
const UPDATED = /^(\d{4}\. \d{1,2}\. \d{1,2}\.) 기준$/;

export function trainingCardView(src: TrainingPublicSource, now: Date): TrainingCardView | null {
  const card = trainingCard(src, now);
  if (!card || !src) return null;
  const start = START.exec(card.startLabel);
  const daily = DAILY.exec(card.todayGoalLabel);
  const total = TOTAL.exec(card.totalLabel);
  const updated = UPDATED.exec(card.updatedDateLabel);
  if (!start?.[1] || !daily?.[1] || !total?.[1] || !updated?.[1]) return null;

  let pace: TrainingCardView["pace"] = null;
  if (card.paceLabel === "계획과 같음") pace = { kind: "same" };
  else if (card.paceLabel !== null) {
    const m = PACE.exec(card.paceLabel);
    if (!m?.[1]) return null;
    pace = { kind: "diff", amountLabel: m[1], word: m[2] === "더" ? "더 달림" : "덜 달림" };
  }
  // 시작일 미정이면 D+와 계획 대비가 없고 누적은 "연동 후 누적"이다(카드 Master 안 A). 판정과 어긋나면 숨긴다.
  const tbd = start[1] === PLACEHOLDER_DATE_LABEL;
  if (tbd !== (card.dplus === null) || tbd !== (pace === null)) return null;

  return {
    dplus: card.dplus,
    startDateLabel: start[1],
    dailyGoalLabel: daily[1],
    pace,
    totalNumberLabel: total[1],
    totalScopeLabel: tbd ? "연동 후 누적" : null,
    goalLabel: card.goalLabel,
    percentLabel: card.percentLabel,
    barRatio: card.barRatio,
    today: card.today,
    updatedDateText: updated[1],
    updatedDateIso: src.updatedOn, // r2: 공개 응답이 이미 KST 날짜다(판정이 형식을 확인했다). <time>에는 날짜만
    stale: card.stale,
    sourceLabel: card.sourceShortLabel,
  };
}
