/**
 * HOME-STRAVA 공개 값 해석·읽기·홈 입력 옮기기(계약 BE-STRAVA-PUBLIC-CONTRACT r2). 모두 가짜 자료.
 */
import { describe, expect, it } from "vitest";
import { parseStravaPublic, toHomeStravaData } from "@/lib/content/strava-public";
import { buildHomeStravaView } from "@/components/home-strava";
import { loadStravaPublic, STRAVA_PUBLIC_RPC, type StravaPublicRpcClient } from "@/server/public-feed/strava-public-source-core";

const DAYS = ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"];
const act = (id: string, date: string, m: number, extra: Record<string, unknown> = {}) => ({
  id, date, sport_type: "Ride", distance_m: m, moving_time_s: 3600, elevation_gain_m: 100, avg_speed_kmh: Math.round(m * 3.6 / 360) / 10,
  strava_url: `https://www.strava.com/activities/${id}`, ...extra,
});
function raw(over: Record<string, unknown> = {}) {
  const activities = [act("991000000003", "2026-12-11", 42600), act("991000000002", "2026-12-10", 20000), act("991000000001", "2026-12-10", 10000)];
  return {
    v: 1, state: "ok", period: { from: DAYS[0], to: DAYS[6] }, synced_at: "2026-12-11T09:12:00+00:00", today_ridden: true,
    summary: { ride_m: 72600, ride_days: 2, moving_time_s: 10800, elevation_gain_m: 300, avg_speed_kmh: 24.2 },
    days: DAYS.map((d) => ({ date: d, ride_m: d === "2026-12-11" ? 42600 : d === "2026-12-10" ? 30000 : 0, goal_met: d === "2026-12-11" })),
    activities, activities_truncated: false, ...over,
  };
}

describe("parseStravaPublic", () => {
  it("정상 값은 알려진 칸만 새 객체로(덤 칸 버림), 시각은 ISO로", () => {
    const s = parseStravaPublic({ ...raw(), athlete_id: "900000001", token: "x", activities: raw().activities.map((a) => ({ ...a, name: "가짜 아침", map: {} })) })!;
    expect(s).not.toBeNull();
    expect(s.syncedAt).toBe("2026-12-11T09:12:00.000Z");
    expect(s.activities[0]).toEqual({ id: "991000000003", date: "2026-12-11", sportType: "Ride", distanceM: 42600, movingTimeS: 3600, elevationGainM: 100, avgSpeedKmh: 42.6 });
    const text = JSON.stringify(s);
    for (const bad of ["900000001", "token", "가짜 아침", "map", "strava_url"]) expect(text).not.toContain(bad);
  });
  it("틀린 모양은 null: 판 번호·상태·기간·날짜 수·목표 표시·종류·링크·기간 밖·중복·빈 목록·100 넘음", () => {
    const bad: unknown[] = [
      null, [], "x", raw({ v: 2 }), raw({ state: "disconnected" }), raw({ period: { from: DAYS[1], to: DAYS[6] } }),
      raw({ synced_at: "어제" }), raw({ today_ridden: "true" }), raw({ activities_truncated: undefined }),
      raw({ days: raw().days.slice(1) }), raw({ days: raw().days.map((d, i) => (i === 6 ? { ...d, goal_met: false } : d)) }),
      raw({ summary: { ...raw().summary, ride_days: 8 } }), raw({ summary: { ...raw().summary, avg_speed_kmh: "24" } }),
      raw({ activities: [] }), raw({ activities: [act("abc", "2026-12-11", 1)] }), raw({ activities: [act("991000000009", "2026-12-04", 1)] }),
      raw({ activities: [act("991000000009", "2026-12-11", 1, { sport_type: "Run" })] }),
      raw({ activities: [act("991000000009", "2026-12-11", 1, { strava_url: "https://example.com/activities/991000000009" })] }),
      raw({ activities: [act("991000000009", "2026-12-11", -1)] }),
      raw({ activities: Array.from({ length: 101 }, (_, i) => act(String(991000001000 + i), "2026-12-11", 1)), activities_truncated: true }),
    ];
    for (const b of bad) expect(parseStravaPublic(b), JSON.stringify(b)?.slice(0, 80)).toBeNull();
    const dup = raw();
    dup.activities[1] = { ...dup.activities[0]! };
    expect(parseStravaPublic(dup)).toBeNull();
  });
  it("잘리지 않은 목록은 합계·날짜별·오늘 표시와 맞아야 함(어긋나면 null), 잘린 목록은 합계 검사 안 함", () => {
    expect(parseStravaPublic(raw({ summary: { ...raw().summary, ride_m: 72601 } }))).toBeNull();
    expect(parseStravaPublic(raw({ today_ridden: false }))).toBeNull();
    expect(parseStravaPublic(raw({ days: raw().days.map((d, i) => (i === 0 ? { ...d, ride_m: 5 } : d)) }))).toBeNull();
    expect(parseStravaPublic(raw({ summary: { ...raw().summary, ride_m: 999999 }, activities_truncated: true }))?.activitiesTruncated).toBe(true);
  });
});

describe("toHomeStravaData", () => {
  it("화면 입력(계약 r1 모양)으로 옮김: 상태·기간·시각·요약·7일·활동(이름 없음, 링크는 번호로)", () => {
    const h = toHomeStravaData(parseStravaPublic(raw({ state: "stale" })))!;
    expect(h).toEqual({
      v: 1, state: "stale", period: { from: "2026-12-05", to: "2026-12-11" }, synced_at: "2026-12-11T09:12:00.000Z", today_ridden: true,
      summary: { ride_m: 72600, ride_days: 2, moving_time_s: 10800, elevation_gain_m: 300, avg_speed_kmh: 24.2 },
      days: DAYS.map((d) => ({ date: d, ride_m: d === "2026-12-11" ? 42600 : d === "2026-12-10" ? 30000 : 0, goal_met: d === "2026-12-11" })),
      activities: [
        { id: "991000000003", date: "2026-12-11", sport_type: "Ride", distance_m: 42600, moving_time_s: 3600, elevation_gain_m: 100, avg_speed_kmh: 42.6, strava_url: "https://www.strava.com/activities/991000000003" },
        { id: "991000000002", date: "2026-12-10", sport_type: "Ride", distance_m: 20000, moving_time_s: 3600, elevation_gain_m: 100, avg_speed_kmh: 20, strava_url: "https://www.strava.com/activities/991000000002" },
        { id: "991000000001", date: "2026-12-10", sport_type: "Ride", distance_m: 10000, moving_time_s: 3600, elevation_gain_m: 100, avg_speed_kmh: 10, strava_url: "https://www.strava.com/activities/991000000001" },
      ],
    });
    expect(JSON.stringify(h)).not.toMatch(/name|athlete|token/);
  });
  it("null은 null, 목록이 잘려도 숨기지 않고 합계는 서버 summary 그대로(화면이 목록으로 다시 세지 않음)", () => {
    expect(toHomeStravaData(null)).toBeNull();
    const t = toHomeStravaData(parseStravaPublic(raw({ summary: { ...raw().summary, ride_m: 999999 }, activities_truncated: true })))!;
    expect(t.summary.ride_m).toBe(999999);
    expect(buildHomeStravaView(t)!.totalKm).toBe("1,000.0");
  });
});

describe("loadStravaPublic", () => {
  const client = (r: { data: unknown; error: unknown } | Error | "hang", calls: unknown[][] = []): StravaPublicRpcClient => ({
    rpc(fn: string, params?: Record<string, unknown>) {
      calls.push([fn, params]);
      if (r === "hang") return new Promise(() => {});
      if (r instanceof Error) throw r;
      return Promise.resolve(r);
    },
  });
  it("공개 함수 하나를 인자 없이 한 번 부르고 해석", async () => {
    const calls: unknown[][] = [];
    expect((await loadStravaPublic(() => client({ data: raw(), error: null }, calls)))?.activities.length).toBe(3);
    expect(calls).toEqual([[STRAVA_PUBLIC_RPC, undefined]]);
    expect(STRAVA_PUBLIC_RPC).toBe("strava_public_snapshot");
  });
  it("설정 없음·오류·예외·DB null·시간 초과는 null", async () => {
    expect(await loadStravaPublic(() => null)).toBeNull();
    expect(await loadStravaPublic(() => client({ data: raw(), error: { message: "x" } }))).toBeNull();
    expect(await loadStravaPublic(() => client(new Error("x")))).toBeNull();
    expect(await loadStravaPublic(() => { throw new Error("설정"); })).toBeNull();
    expect(await loadStravaPublic(() => client({ data: null, error: null }))).toBeNull();
    const t0 = Date.now();
    expect(await loadStravaPublic(() => client("hang"), 50)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
