import { describe, expect, it } from "vitest";
import {
  DATE_TBD, JOURNEY_PLAN_KM, JOURNEY_PLAN_SCOPE_LABEL, TRAINING_DAILY_METERS, TRAINING_DAYS, TRAINING_GOAL_METERS,
  TRAINING_STALE_AFTER_HOURS, trainingCard, type TrainingPublicSource,
} from "@/lib/content/training-public";

const base: NonNullable<TrainingPublicSource> = {
  approvedAt: "2027-01-15", // 갱신(KST 1/15) 당일 승인(T3)
  trainingStartDate: "2026-12-01",
  totalMeters: 12_480_000,
  today: { date: "2027-01-15", kind: "distance", meters: 38_549 },
  updatedOn: "2027-01-15", // 마지막 입력의 KST 날짜(r2)
  stale: false, // DB 판정(r2)
  source: "admin_manual",
};
const NOW = new Date("2027-01-15T03:00:00Z"); // 1/15 12:00 KST
const card = (over: Partial<NonNullable<TrainingPublicSource>> = {}, now = NOW) =>
  trainingCard({ ...base, ...over } as TrainingPublicSource, now);

describe("HOME-03 상수", () => {
  it("하루 × 일수 = 훈련 목표, 여정 거리와 다르다", () => {
    expect(TRAINING_DAILY_METERS * TRAINING_DAYS).toBe(TRAINING_GOAL_METERS);
    expect(TRAINING_GOAL_METERS).toBe(38_500_000);
    expect(JOURNEY_PLAN_KM * 1000).not.toBe(TRAINING_GOAL_METERS);
    expect(JOURNEY_PLAN_SCOPE_LABEL).toBe("자전거 구간"); // 주인님 결정 2026-11-28
  });
});

describe("HOME-08 훈련 카드", () => {
  it("정상: 수치·D+·날짜 단위 갱신·출처", () => {
    expect(card()).toEqual({
      dplus: 46, // 12/1 → 1/15 = 45일 차이 + 첫날 1(주인님 결정)
      startLabel: "2026년 12월 1일 시작",
      todayGoalLabel: "오늘 목표 38.5km",
      paceLabel: "10,709.0km 더 달림", // 12,480km − 46일 × 38.5km(쉬는 날 포함)
      totalLabel: "12,480.0km",
      goalLabel: "38,500km",
      percentLabel: "32.4%",
      barRatio: 12_480_000 / 38_500_000,
      today: { kind: "distance", label: "38.5km" },
      updatedDateLabel: "2027. 1. 15. 기준",
      stale: false,
      sourceLabel: "관리자 입력 기록 기준",
      sourceShortLabel: "관리자 입력 기록",
    });
    expect(card({ trainingStartDate: "2027-01-15" })?.dplus).toBe(1); // 시작일 = 1일차
    expect(JSON.stringify(card())).not.toMatch(/\d{2}:\d{2}/); // 시각 비노출(r2는 날짜만 받는다)
  });

  it("D+는 요청 시각의 KST 날짜로 바뀐다(데이터가 늦어도)", () => {
    expect(card({}, new Date("2027-01-15T14:59:59Z"))?.dplus).toBe(46); // 1/15 23:59 KST
    expect(card({}, new Date("2027-01-15T15:00:00Z"))?.dplus).toBe(47); // 1/16 00:00 KST
  });

  it("오늘 기록은 KST 오늘 날짜일 때만, 자정 뒤 어제 기록은 '기록 확인 전'", () => {
    expect(card({}, new Date("2027-01-15T15:00:00Z"))?.today).toEqual({ kind: "unconfirmed" });
    expect(card({ today: { date: "2027-01-15", kind: "rest" } })?.today).toEqual({ kind: "rest" });
    expect(card({ today: null })?.today).toEqual({ kind: "unconfirmed" });
    expect(card({ today: { date: "2027-01-15", kind: "distance", meters: 1.5 } })?.today).toEqual({ kind: "unconfirmed" });
  });

  it("갱신 지연은 DB 판정값(stale)을 그대로 쓴다, 지연이면 오늘 칸도 확인 전(r2)", () => {
    expect(TRAINING_STALE_AFTER_HOURS).toBe(36); // 기준 기록(36:00 경계 판정은 DB 공개 함수 시험이 맡는다)
    expect(trainingCard.length).toBe(2); // 기준 시간 인자 없음: 호출부가 36시간을 바꿀 수 없다
    expect(card({ updatedOn: "2027-01-14", stale: false })?.stale).toBe(false);
    const late = card({ updatedOn: "2027-01-14", stale: true, today: { date: "2027-01-15", kind: "distance", meters: 1000 } });
    expect(late?.stale).toBe(true);
    expect(late?.today).toEqual({ kind: "unconfirmed" });
    expect(late?.updatedDateLabel).toBe("2027. 1. 14. 기준");
  });

  it("날짜와 늦음 조합(r2): 늦음이면 마지막 입력일이 오늘보다 하루 이상 앞, 정상이면 이틀 안, 어긋나면 숨김", () => {
    // 요청 1/15 12:00 KST
    expect(card({ updatedOn: "2027-01-15", stale: true })).toBeNull(); // 오늘 입력이 36시간을 넘을 수 없다
    expect(card({ updatedOn: "2027-01-14", stale: true })?.stale).toBe(true);
    expect(card({ updatedOn: "2027-01-13", stale: false })?.stale).toBe(false); // 1/13 23:59 입력은 1/15 11:59까지 정상
    expect(card({ updatedOn: "2027-01-12", stale: false })).toBeNull(); // 사흘 전 입력이 정상일 수 없다
    expect(card({ updatedOn: "2027-01-12", stale: true })?.stale).toBe(true);
    // KST 자정 경계: 1/15 입력·늦음은 1/15 23:59:59 KST까지 어긋남, 1/16 00:00 KST부터 가능
    expect(card({ updatedOn: "2027-01-15", stale: true }, new Date("2027-01-15T14:59:59Z"))).toBeNull();
    expect(card({ updatedOn: "2027-01-15", stale: true }, new Date("2027-01-15T15:00:00Z"))?.stale).toBe(true);
  });

  it("달성률은 내림·100% 상한", () => {
    expect(card({ totalMeters: 38_499_999 })?.percentLabel).toBe("99.9%");
    expect(card({ totalMeters: 38_500_000 })?.percentLabel).toBe("100.0%");
    expect(card({ totalMeters: 50_000_000 })).toMatchObject({ percentLabel: "100.0%", barRatio: 1 });
    expect(card({ totalMeters: 0 })).toMatchObject({ percentLabel: "0.0%", totalLabel: "0.0km" });
    expect(card({ totalMeters: 12_480_099 })?.totalLabel).toBe("12,480.0km"); // km도 내림
  });

  it("그리지 않는 경우: 미승인·형식 오류·미래 값", () => {
    expect(trainingCard(null, NOW)).toBeNull();
    for (const over of [
      { approvedAt: "" }, { approvedAt: "2027-02-30" },
      { trainingStartDate: "2027-01-16" }, { trainingStartDate: "2026-13-01" },
      { totalMeters: -1 }, { totalMeters: 1.5 }, { totalMeters: Infinity }, { totalMeters: "12480000" },
      { updatedOn: "2027-01-16" }, { updatedOn: "2027-02-30" }, { updatedOn: "2027-01-15T00:00:00Z" }, { updatedOn: "아무 값" }, { updatedOn: undefined },
      { stale: "false" }, { stale: 0 }, { stale: null }, { stale: undefined }, // r2: 늦음 값 누락·잘못된 형식
      { source: "unknown" }, { source: "self_record" }, { source: "strava" }, // 계약 §11 F1: 예전 값·아직 없는 입력원은 숨김
      { source: "toString" }, { source: "constructor" }, { source: "__proto__" }, // 원형 사슬 이름
    ] as Partial<NonNullable<TrainingPublicSource>>[]) expect([over, card(over)]).toEqual([over, null]);
    expect(trainingCard(base, new Date(NaN))).toBeNull();
  });

  it("미래 승인일은 그리지 않는다(Master T4), 같은 KST 날짜 승인은 유효", () => {
    expect(card({ approvedAt: "2027-01-16" })).toBeNull(); // 요청 1/15 12:00 KST, 승인 내일
    expect(card({ approvedAt: "2028-01-01" })).toBeNull();
    expect(card({ approvedAt: "2027-01-15" })?.dplus).toBe(46); // 오늘 승인
    expect(card({ approvedAt: "2027-01-14" })).toBeNull(); // 과거 승인이지만 갱신(KST 1/15)보다 앞 → T3로 숨김
    // KST 자정 경계: 1/16 승인은 1/15 23:59:59 KST에는 숨김, 1/16 00:00 KST부터 유효
    expect(card({ approvedAt: "2027-01-16" }, new Date("2027-01-15T14:59:59Z"))).toBeNull();
    expect(card({ approvedAt: "2027-01-16" }, new Date("2027-01-15T15:00:00Z"))?.dplus).toBe(47);
  });

  it("T3 갱신마다 승인: 승인일이 마지막 입력의 KST 날짜보다 앞이면 그리지 않는다, 같은 날·뒤는 유효(r2 날짜 비교)", () => {
    // KST 날짜 변환은 DB가 하고(updatedOn), 여기서는 날짜끼리 비교한다
    expect(card({ approvedAt: "2027-01-14", updatedOn: "2027-01-15" })).toBeNull();
    expect(card({ approvedAt: "2027-01-15", updatedOn: "2027-01-15" })).not.toBeNull();
    expect(card({ approvedAt: "2027-01-14", updatedOn: "2027-01-14" })).not.toBeNull();
    // 입력 1/13, 승인 1/15(입력 뒤 승인) → 그림, 늦음은 DB 판정대로
    expect(card({ approvedAt: "2027-01-15", updatedOn: "2027-01-13", stale: true })?.stale).toBe(true);
    // 날짜 형식 오류는 T3 전에 거부
    expect(card({ approvedAt: "2027-01-15", updatedOn: "아무 값" })).toBeNull();
  });
});

describe("주인님 결정 2026-12-02 관리자 직접 입력(계약 §8, Q6)", () => {
  it("출처 표기: 계약 값은 '관리자 입력 기록 기준', 끝줄 짧은 표기는 '기준' 없이", () => {
    const c = card();
    expect(c?.sourceLabel).toBe("관리자 입력 기록 기준");
    expect(c?.sourceShortLabel).toBe("관리자 입력 기록");
    expect(c?.sourceShortLabel).not.toMatch(/기준/);
    // 끝줄 모양 `{짧은 표기} · {날짜} 기준`에서 "기준"은 한 번만 나온다
    expect(`${c?.sourceShortLabel} · ${c?.updatedDateLabel}`.match(/기준/g)).toHaveLength(1);
    expect(JSON.stringify(c)).not.toMatch(/본인 기록/);
  });
});

describe("주인님 결정 2026-11-28", () => {
  it("쉬는 날도 하루 목표에 포함: 계획 누적 = 38.5km × 일차", () => {
    // 1/1 시작 → 1/15는 15일차, 계획 577.5km. 쉬는 날이어도 목표는 줄지 않는다.
    const rest = { date: "2027-01-15", kind: "rest" } as const;
    expect(card({ trainingStartDate: "2027-01-01", totalMeters: 577_500, today: rest })?.paceLabel).toBe("계획과 같음");
    expect(card({ trainingStartDate: "2027-01-01", totalMeters: 539_000, today: rest })?.paceLabel).toBe("38.5km 덜 달림");
    expect(card({ trainingStartDate: "2027-01-01", totalMeters: 539_000, today: rest })?.today).toEqual({ kind: "rest" });
  });
  it("1,000일이 지나면 계획 누적은 38,500km에서 멈춘다", () => {
    const now = new Date("2030-01-15T03:00:00Z");
    expect(card({ trainingStartDate: "2026-12-01", totalMeters: 38_500_000, approvedAt: "2030-01-15", updatedOn: "2030-01-15", today: null }, now)?.paceLabel).toBe("계획과 같음");
  });
  it("시작일 미정(TBD): 자리 표시 글자, D+·계획 대비는 숨김", () => {
    const c = card({ trainingStartDate: DATE_TBD });
    expect(c?.startLabel).toBe("202X년 xx월 xx일 시작");
    expect(c?.dplus).toBeNull();
    expect(c?.paceLabel).toBeNull();
    expect(c?.totalLabel).toBe("12,480.0km");
    expect(card({ trainingStartDate: "202X-xx-xx" })).toBeNull(); // 자리 표시 글자 자체는 데이터로 받지 않는다
  });
});
