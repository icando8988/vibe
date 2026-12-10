/**
 * HOME-08 홈 카드 연결 후보(F3) 시험. 계약 BE-HOME08-ADMIN-MANUAL-CONTRACT-20261202 §4.5·§8·§10·§11 F3.
 * 합성 승인 fixture만 쓴다(실제 기록·계정·DB 아님). 공개 함수가 주는 7개 필드 모양 그대로다(계약 r2: updatedOn, stale).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { trainingCard, type TrainingPublicSource } from "@/lib/content/training-public";
import { trainingCardView } from "@/lib/content/training-card-view";

vi.mock("server-only", () => ({}));
// 12-11: 홈 카드 자리는 출항 전 묶음 안(HomeTrainingInGroup). 값 판정 시험은 그대로다.
const { HomeTrainingInGroup: HomeTraining } = await import("@/components/project-home");

const approved: NonNullable<TrainingPublicSource> = {
  approvedAt: "2027-01-15",
  trainingStartDate: "2026-12-01",
  totalMeters: 12_480_000,
  today: { date: "2027-01-15", kind: "distance", meters: 38_549 },
  updatedOn: "2027-01-15",
  stale: false,
  source: "admin_manual",
};
const NOW = new Date("2027-01-15T03:00:00Z");
const view = (over: Partial<NonNullable<TrainingPublicSource>> = {}, now = NOW) =>
  trainingCardView({ ...approved, ...over } as TrainingPublicSource, now);
const home = (over: Partial<NonNullable<TrainingPublicSource>> = {}) =>
  renderToStaticMarkup(createElement(HomeTraining, { card: view(over) }));
const text = (h: string) => h.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " ");

describe("공개 7개 필드(r2) → 카드 화면 자료", () => {
  it("승인 fixture: 카드 값이 판정 모듈 결과와 같다", () => {
    const c = trainingCard(approved, NOW);
    expect(view()).toEqual({
      dplus: c?.dplus,
      startDateLabel: "2026년 12월 1일",
      dailyGoalLabel: "38.5km",
      pace: { kind: "diff", amountLabel: "10,709.0km", word: "더 달림" },
      totalNumberLabel: "12,480.0",
      totalScopeLabel: null,
      goalLabel: c?.goalLabel,
      percentLabel: c?.percentLabel,
      barRatio: c?.barRatio,
      today: c?.today,
      updatedDateText: "2027. 1. 15.",
      updatedDateIso: "2027-01-15",
      stale: false,
      sourceLabel: "관리자 입력 기록",
    });
    expect(c?.sourceLabel).toBe("관리자 입력 기록 기준"); // 계약 값은 모듈에 그대로
  });

  it("계획 대비: 같음, 덜 달림", () => {
    const rest = { date: "2027-01-15", kind: "rest" } as const;
    expect(view({ trainingStartDate: "2027-01-01", totalMeters: 577_500, today: rest })?.pace).toEqual({ kind: "same" });
    expect(view({ trainingStartDate: "2027-01-01", totalMeters: 539_000, today: rest })?.pace)
      .toEqual({ kind: "diff", amountLabel: "38.5km", word: "덜 달림" });
  });

  it("무기록(today null)은 '확인 중', 쉬는 날로 바꾸지 않는다(Q4)", () => {
    expect(view({ today: null })?.today).toEqual({ kind: "unconfirmed" });
    expect(text(home({ today: null }))).toContain("확인 중");
    expect(text(home({ today: null }))).toContain("오늘확인 중"); // 끝줄 고정 문장 "쉬는 날도 포함"과 섞이지 않게 오늘 칸만 본다
    expect(text(home({ today: null }))).not.toMatch(/오늘쉬는 날/);
  });

  it("시작일 미정(Q10): D+·계획 대비 없음, '연동 후 누적'", () => {
    expect(view({ trainingStartDate: "TBD" })).toMatchObject({
      dplus: null, pace: null, totalScopeLabel: "연동 후 누적", startDateLabel: "202X년 xx월 xx일",
    });
  });

  it("null이면 카드와 구역을 숨긴다: 승인본 없음, 공개 중단, 예전 출처, 모르는 출처, 형식 오류", () => {
    expect(trainingCardView(null, NOW)).toBeNull();
    for (const over of [
      { source: "self_record" }, { source: "strava" }, { totalMeters: -1 }, { approvedAt: "2027-01-16" },
      { stale: undefined }, { updatedOn: undefined }, { updatedOn: "2027-01-16" }, { updatedOn: "2027-01-15", stale: true }, // r2 누락·미래·조합 어긋남
    ] as Partial<NonNullable<TrainingPublicSource>>[]) {
      expect([over, view(over)]).toEqual([over, null]);
    }
    expect(renderToStaticMarkup(createElement(HomeTraining, { card: trainingCardView(null, NOW) }))).toBe("");
  });

  it("늦음(DB 판정)이면 카드에 늦음 안내, 날짜는 updatedOn 그대로(r2)", () => {
    expect(view({ updatedOn: "2027-01-14", stale: true })).toMatchObject({ stale: true, updatedDateIso: "2027-01-14", updatedDateText: "2027. 1. 14.", today: { kind: "unconfirmed" } });
    expect(home({ updatedOn: "2027-01-14", stale: true })).toContain('<time dateTime="2027-01-14">2027. 1. 14.</time>');
    expect(home({ updatedOn: "2027-01-14", stale: true })).toContain("ds-train-stale");
    expect(home()).not.toContain("ds-train-stale");
  });

  it("공개 함수가 7개 필드 밖의 값을 더 보내도(예전 입력 시각 포함) 카드에 나오지 않는다", () => {
    const leaked = { ...approved, enteredBy: "00000000-0000-0000-0000-000000000000", reason: "사유 원문", seq: 7, updatedAt: "2027-01-14T22:40:00.000Z" } as unknown as TrainingPublicSource;
    const h = renderToStaticMarkup(createElement(HomeTraining, { card: trainingCardView(leaked, NOW) }));
    expect(h).not.toMatch(/00000000|사유 원문|22:40|07:40/);
    expect(h).toContain("12,480.0");
  });
});

describe("홈 카드 끝줄(Q6)", () => {
  it("출처는 '관리자 입력 기록', '기준'은 날짜 뒤 한 번만, '본인 기록' 없음", () => {
    const t = text(home());
    expect(t).toContain("관리자 입력 기록 · 2027. 1. 15. 기준");
    expect(t).not.toContain("관리자 입력 기록 기준");
    expect(t).not.toContain("본인 기록");
  });
});
