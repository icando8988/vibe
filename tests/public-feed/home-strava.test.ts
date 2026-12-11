import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeStrava, buildHomeStravaView, type HomeStravaActivity, type HomeStravaData } from "@/components/home-strava";
import { HomeMetrics, ProjectHome } from "@/components/project-home";

// 가짜 자료만 쓴다(운영 Strava 값 없음). 모양은 Claude-back 공개 계약 r1(strava_public_snapshot).
const act = (id: string, date: string, km: number, minutes: number, elev: number, speed: number | null, extra: Partial<HomeStravaActivity> = {}): HomeStravaActivity => ({
  id, date, sport_type: "Ride", distance_m: Math.round(km * 1000), moving_time_s: minutes * 60, elevation_gain_m: elev, avg_speed_kmh: speed, strava_url: `https://www.strava.com/activities/${id}`, ...extra,
});
const day = (date: string, km: number) => ({ date, ride_m: Math.round(km * 1000), goal_met: km >= 38.5 });
export const FAKE_STRAVA: HomeStravaData = {
  v: 1,
  state: "ok",
  period: { from: "2026-12-05", to: "2026-12-11" },
  synced_at: "2026-12-11T09:05:00.000Z",
  today_ridden: true,
  summary: { ride_m: 182400, ride_days: 5, moving_time_s: 26040, elevation_gain_m: 1760, avg_speed_kmh: 25.2 },
  days: [day("2026-12-05", 41.2), day("2026-12-06", 0), day("2026-12-07", 38.8), day("2026-12-08", 29.5), day("2026-12-09", 0), day("2026-12-10", 30.3), day("2026-12-11", 42.6)],
  activities: [
    act("1006", "2026-12-11", 12.6, 32, 160, 23.6),
    act("1005", "2026-12-11", 30.0, 70, 250, 25.7),
    act("1004", "2026-12-10", 30.3, 72, 520, 25.3, { sport_type: "VirtualRide" }),
    act("1003", "2026-12-08", 29.5, 70, 190, 25.3),
    act("1002", "2026-12-07", 38.8, 92, 260, 25.3, { sport_type: "GravelRide" }),
    act("1001", "2026-12-05", 41.2, 98, 380, 25.2),
  ],
};
const html = (data: HomeStravaData | null) => renderToStaticMarkup(createElement(HomeStrava, { view: buildHomeStravaView(data) }));
const EMPTY: HomeStravaData = { ...FAKE_STRAVA, today_ridden: false, summary: { ride_m: 0, ride_days: 0, moving_time_s: 0, elevation_gain_m: 0, avg_speed_kmh: null }, days: FAKE_STRAVA.days.map((d) => ({ ...d, ride_m: 0, goal_met: false })), activities: [] };

describe("홈 Strava 쇼케이스 값(서버 집계 기준)", () => {
  it("요약은 summary 그대로: 합계·평균·일수·시간·고도·속도", () => {
    const v = buildHomeStravaView(FAKE_STRAVA)!;
    expect(v).toMatchObject({ totalKm: "182.4", averageKm: "26.1", rideDays: 5, movingTime: "7시간 14분", elevation: "1,760m", avgSpeed: "25.2km/h", todayEmpty: false });
    expect(v.period).toBe("최근 7일\u00a0· 2026.12.05–12.11");
    expect(v.syncedText).toBe("2026년 12월 11일 18:05");
  });
  it("막대는 days로: 목표 달성은 서버 goal_met, 0은 빈칸, 눈금 60km", () => {
    const v = buildHomeStravaView(FAKE_STRAVA)!;
    expect(v.bars.map((b) => [b.label, b.text, b.tone])).toEqual([
      ["12.05", "41.2", "goal"], ["12.06", "0", "zero"], ["12.07", "38.8", "goal"], ["12.08", "29.5", "ride"],
      ["12.09", "0", "zero"], ["12.10", "30.3", "ride"], ["12.11", "42.6", "goal"],
    ]);
    expect(v.goalPercent).toBe(64.2);
    expect(v.bars[0]!.percent).toBe(68.7);
    const flipped = buildHomeStravaView({ ...FAKE_STRAVA, days: FAKE_STRAVA.days.map((d, i) => (i === 0 ? { ...d, goal_met: false } : d)) })!;
    expect(flipped.bars[0]!.tone).toBe("ride");
  });
  it("activities가 20건에서 잘려도 합계·막대·날짜 합계는 서버 집계(목록으로 다시 세지 않음)", () => {
    const v = buildHomeStravaView({ ...FAKE_STRAVA, summary: { ...FAKE_STRAVA.summary, ride_m: 250000 }, activities: FAKE_STRAVA.activities.slice(0, 1) })!;
    expect(v.totalKm).toBe("250.0");
    expect(v.bars[6]!.text).toBe("42.6");
    expect(v.days).toHaveLength(1);
    expect(v.days[0]).toMatchObject({ km: "42.6km", goal: true });
    expect(v.days[0]!.activities.map((a) => a.km)).toEqual(["12.6km"]);
  });
  it("최근 공개 활동은 최신 20개까지(합계는 그대로)", () => {
    const many = Array.from({ length: 30 }, (_, i) => act(String(5000 + i), "2026-12-11", 1, 3, 0, 20));
    const v = buildHomeStravaView({ ...FAKE_STRAVA, activities: many })!;
    expect(v.days.flatMap((d) => d.activities)).toHaveLength(20);
    expect(v.totalKm).toBe("182.4");
  });
  it("최근 공개 활동: 최신 4일, 같은 날 묶음, 이름 없이 종류·km·시간·상승·속도", () => {
    const v = buildHomeStravaView(FAKE_STRAVA)!;
    expect(v.days.map((d) => d.label)).toEqual(["2026.12.11 (금)", "2026.12.10 (목)", "2026.12.08 (화)", "2026.12.07 (월)"]);
    expect(v.days[0]!.activities.map((a) => a.km)).toEqual(["12.6km", "30.0km"]);
    expect(v.days[1]!.activities[0]).toEqual({ id: "1004", sport: "실내 자전거", km: "30.3km", time: "1시간 12분", elevation: "상승 520m", speed: "25.3km/h" });
    const out = html(FAKE_STRAVA);
    expect(out).toContain(">최근 공개 활동</h4>");
    expect(out).not.toContain("자전거 주행");
  });
  it("오늘 기록 없음(today_ridden=false): '오늘 주행 대기'와 안내 한 줄", () => {
    const out = html({ ...FAKE_STRAVA, today_ridden: false });
    expect(out).toContain("오늘 주행 대기");
    expect(out).toContain("오늘은 아직 기록된 주행이 없습니다.");
    expect(out).not.toContain("동기화 정상");
  });
  it("갱신 지연: 마지막 값과 기준 시각 띠", () => {
    const out = html({ ...FAKE_STRAVA, state: "stale" });
    expect(out).toContain("갱신 지연");
    expect(out).toContain('class="ds-hs-banner"><strong><time dateTime="2026-12-11T09:05:00.000Z">2026년 12월 11일 18:05</time> 기준</strong> 최신 동기화가 늦어');
    expect(out).toContain("182.4");
  });
  it("7일 0건: 빈 안내는 하나만(AGY 제안), 평균 속도 '기록 없음'", () => {
    const out = html(EMPTY);
    expect(out).toContain("최근 7일 동안 공개된 주행이 없습니다.");
    expect(out).not.toContain("오늘은 아직");
    expect(out.match(/ds-hs-empty-note/g)).toHaveLength(1);
    expect(out).toContain('<dd><span class="ds-hs-num"><span>기록</span> <span>없음</span></span></dd>');
    expect(out).not.toContain("ds-hs-day-top");
  });
  it("요약 수치는 띄어쓰기·숫자와 단위 덩어리로", () => {
    const out = html(FAKE_STRAVA);
    expect(out).toContain('<dd><span class="ds-hs-num"><span>25.2</span><span>km/h</span></span></dd>');
    expect(out).toContain('<dd><span class="ds-hs-num"><span>7시간</span> <span>14분</span></span></dd>');
  });
  it("계약과 다르면 구역 없음: null·판 번호·상태·기간·시각·요약·7일 칸", () => {
    expect(html(null)).toBe("");
    const bad: Partial<HomeStravaData>[] = [
      { v: 2 as never }, { state: "disconnected" as never }, { today_ridden: "yes" as never },
      { period: { from: "2026-12-04", to: "2026-12-11" } }, { period: { from: "2026-02-24", to: "2026-02-30" } }, { synced_at: "어제" },
      { summary: { ...FAKE_STRAVA.summary, ride_m: -1 } }, { summary: { ...FAKE_STRAVA.summary, ride_days: 8 } }, { summary: { ...FAKE_STRAVA.summary, avg_speed_kmh: Number.NaN } },
      { days: FAKE_STRAVA.days.slice(1) }, { days: [...FAKE_STRAVA.days].reverse() }, { days: FAKE_STRAVA.days.map((d, i) => (i === 3 ? { ...d, goal_met: "y" as never } : d)) },
    ];
    for (const b of bad) expect(buildHomeStravaView({ ...FAKE_STRAVA, ...b }), JSON.stringify(b)).toBeNull();
  });
  it("잘못된 활동 줄만 뺀다(기간 밖·번호·종목·음수·링크 불일치)", () => {
    const wrong = [
      act("2001", "2026-12-04", 50, 100, 0, 30), act("2002", "2026-12-12", 50, 100, 0, 30), act("abc", "2026-12-09", 50, 100, 0, 30),
      act("2003", "2026-12-09", 50, 100, 0, 30, { sport_type: "Run" }), act("2004", "2026-12-09", -1, 100, 0, 30), act("2005", "2026-12-09", 10, 100, 0, -2),
      act("2006", "2026-12-09", 10, 10, 0, 30, { strava_url: "https://evil.example/activities/2006" }), act("2007", "2026-12-09", 10, 10, 0, 30, { strava_url: "https://www.strava.com/activities/9999" }),
    ];
    const v = buildHomeStravaView({ ...FAKE_STRAVA, activities: [...FAKE_STRAVA.activities, ...wrong] })!;
    expect(v.days.flatMap((d) => d.activities.map((a) => a.id))).toEqual(["1006", "1005", "1004", "1003", "1002"]);
    expect(html({ ...FAKE_STRAVA, activities: wrong })).not.toContain("evil.example");
  });
  it("Strava 표기: 활동별 링크 없음(주인님 지시 12-11), 활동 줄은 그대로, Powered by Strava 로고, 막대 그림 설명", () => {
    const out = html(FAKE_STRAVA);
    for (const gone of ["View on Strava", "ds-hs-link", "<a ", "strava.com/activities", "새 창"]) expect(out, gone).not.toContain(gone);
    expect(out.match(/<li class="ds-hs-act">/g)).toHaveLength(5);
    expect(out).toContain('<li class="ds-hs-act"><div class="ds-hs-act-main"><p class="ds-hs-act-title"><span class="ds-hs-type">실내 자전거</span> <span class="ds-hs-act-name">30.3km</span></p>');
    expect(out).toMatch(/<\/p><\/div><\/li>/);
    const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
    expect(css).not.toContain("ds-hs-link");
    expect(out).toContain('alt="Powered by Strava"');
    expect(out).toContain('src="/images/strava/api_logo_pwrdBy_strava_horiz_orange.svg"');
    expect(out).toContain('role="img" aria-label="최근 7일 하루 주행 거리. 12.05 41.2km, 12.06 0km,');
  });
  it("제목 위계: 구역 h3, 안쪽 h4 둘", () => {
    const out = html(FAKE_STRAVA);
    expect(out).toContain('<h3 id="home-strava-title" class="ds-hs-title">최근 Strava 주행 기록</h3>');
    expect(out.match(/<h4/g)).toHaveLength(2);
  });
});

describe("홈 연결", () => {
  it("HomeMetrics: 값이 있으면 도전 수치 카드 바로 뒤에(출처 안내 줄 없음), 없으면 없음", () => {
    const withS = renderToStaticMarkup(HomeMetrics({ strava: FAKE_STRAVA }));
    const cards = withS.indexOf('class="ds-metric-group ds-metric-group--journey"');
    expect(cards).toBeGreaterThan(0);
    expect(withS.indexOf('class="ds-hs"')).toBeGreaterThan(cards);
    expect(withS).toMatch(/<\/section><\/div><section class="ds-hs"/);
    expect(withS).not.toContain("ds-metrics-src");
    expect(renderToStaticMarkup(createElement(HomeMetrics))).not.toContain("ds-hs");
  });
  it("ProjectHome 기본값(page가 아직 넘기지 않음)은 Strava 구역 없음, 가짜 숫자 0", () => {
    const plain = renderToStaticMarkup(createElement(ProjectHome));
    expect(plain).not.toContain("home-strava-title");
    expect(plain).not.toContain("182.4");
    expect(renderToStaticMarkup(createElement(ProjectHome, { strava: FAKE_STRAVA }))).toContain("home-strava-title");
  });
});
