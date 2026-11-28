import { describe, expect, it } from "vitest";
import {
  DEPARTURE_DATE_TBD,
  DEPARTURE_DATE_TBD_LABEL,
  departureDateDisplay,
  departureDateLabel,
  departureLine,
  departureState,
  isDepartureDateTbd,
  kstDateKey,
} from "@/lib/domain/departure-countdown";

const PLAN = "2029-03-15"; // 개발 계획 HOME-02의 출항 예정일(승인 대기)

describe("HOME-02 출항일 표시 규칙(KST 달력 날짜 차이)", () => {
  it("Design 시안 기준값: 2026-11-22(KST)에 844일", () => {
    expect(departureState(PLAN, new Date("2026-11-22T12:00:00+09:00"))).toEqual({ kind: "before", days: 844 });
    expect(departureLine(PLAN, new Date("2026-11-22T12:00:00+09:00"))).toEqual({ main: "부산항 출항까지 844일", badge: "D-844", dateLabel: "2029년 3월 15일 출항 예정(계획)" });
  });

  it("KST 자정 경계: UTC로는 전날이어도 KST 날짜로 센다", () => {
    // 2029-03-14T15:00Z = KST 3월 15일 00:00 → 당일
    expect(departureState(PLAN, new Date("2029-03-14T15:00:00Z"))).toEqual({ kind: "today" });
    // 1초 전은 KST 3월 14일 23:59:59 → 1일 전
    expect(departureState(PLAN, new Date("2029-03-14T14:59:59Z"))).toEqual({ kind: "before", days: 1 });
  });

  it("당일은 하루 내내 같고, 다음 KST 자정부터 출항한 지 1일(D+1)", () => {
    expect(departureState(PLAN, new Date("2029-03-15T23:59:59+09:00"))).toEqual({ kind: "today" });
    expect(departureLine(PLAN, new Date("2029-03-15T08:00:00+09:00"))).toEqual({ main: "오늘 부산항에서 출항합니다", badge: "D-DAY", dateLabel: "2029년 3월 15일 출항" });
    expect(departureState(PLAN, new Date("2029-03-16T00:00:00+09:00"))).toEqual({ kind: "after", days: 1 });
    expect(departureLine(PLAN, new Date("2029-03-16T00:00:00+09:00"))).toEqual({ main: "출항한 지 1일", badge: "D+1", dateLabel: "2029년 3월 15일 출항" });
    expect(departureLine(PLAN, new Date("2030-03-15T09:00:00+09:00"))).toEqual({ main: "출항한 지 365일", badge: "D+365", dateLabel: "2029년 3월 15일 출항" });
  });

  it("윤년(2028-02-29)을 포함해 센다", () => {
    expect(departureState("2028-03-01", new Date("2028-02-28T10:00:00+09:00"))).toEqual({ kind: "before", days: 2 });
  });

  it("천 단위 쉼표", () => {
    expect(departureLine(PLAN, new Date("2026-01-01T00:00:00+09:00"))?.main).toBe("부산항 출항까지 1,169일");
  });

  it("미승인·형식 오류·없는 날짜·잘못된 시각 → null(줄을 그리지 않음)", () => {
    const now = new Date("2026-11-27T09:00:00+09:00");
    for (const bad of [null, undefined, "", "2029-3-15", "2029/03/15", "2029-02-30", "2029-13-01", "2029-03-15T00:00:00Z"]) {
      expect(departureState(bad, now)).toBeNull();
      expect(departureLine(bad, now)).toBeNull();
    }
    expect(departureState(PLAN, new Date("잘못된 시각"))).toBeNull();
    expect(departureDateLabel("2029-02-30")).toBeNull();
  });

  it("미정(TBD): 날짜로 읽지 않고 D-N·D+·배지·남은 일수가 없으며 자리 표시 글자만 준다", () => {
    expect(DEPARTURE_DATE_TBD).toBe("TBD");
    expect(DEPARTURE_DATE_TBD_LABEL).toBe("202X년 xx월 xx일");
    for (const now of [new Date("2026-11-28T09:00:00+09:00"), new Date("2029-03-15T09:00:00+09:00"), new Date("2040-01-01T00:00:00Z")]) {
      expect(departureState(DEPARTURE_DATE_TBD, now)).toBeNull();
      expect(departureLine(DEPARTURE_DATE_TBD, now)).toBeNull();
    }
    expect(departureDateLabel(DEPARTURE_DATE_TBD)).toBeNull();
    expect(isDepartureDateTbd(DEPARTURE_DATE_TBD)).toBe(true);
    const shown = departureDateDisplay(DEPARTURE_DATE_TBD);
    expect(shown).toEqual({ kind: "tbd", text: "202X년 xx월 xx일" });
    expect(shown?.text).not.toMatch(/\d+일$|D[-+]|D-DAY|\d{4}년/);
  });

  it("TBD와 비슷한 값은 미정이 아니라 형식 오류(null)로 본다", () => {
    const now = new Date("2026-11-28T09:00:00+09:00");
    for (const bad of ["tbd", " TBD", "TBD ", "202X-xx-xx", "202X년 xx월 xx일"]) {
      expect(isDepartureDateTbd(bad)).toBe(false);
      expect(departureState(bad, now)).toBeNull();
      expect(departureLine(bad, now)).toBeNull();
      expect(departureDateDisplay(bad)).toBeNull();
    }
    for (const empty of [null, undefined, "", "2029-02-30"]) expect(departureDateDisplay(empty)).toBeNull();
  });

  it("확정 날짜는 기존 계산과 날짜 글자를 그대로 쓴다", () => {
    expect(isDepartureDateTbd(PLAN)).toBe(false);
    expect(departureDateDisplay(PLAN)).toEqual({ kind: "confirmed", text: "2029년 3월 15일" });
    expect(departureLine(PLAN, new Date("2026-11-22T12:00:00+09:00"))?.badge).toBe("D-844");
  });

  it("kstDateKey는 실행 환경 시간대와 무관하다", () => {
    expect(kstDateKey(new Date("2026-11-26T15:00:00Z"))).toBe("2026-11-27");
    expect(kstDateKey(new Date("2026-11-26T14:59:59Z"))).toBe("2026-11-26");
  });
});
