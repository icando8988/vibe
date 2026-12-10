/**
 * HOME-STRAVA 공개 값(계약 BE-STRAVA-PUBLIC-CONTRACT r2) — 모양 검사와 홈 화면 입력으로 옮기기. 순수 함수만.
 * - 입력은 DB 공개 함수 strava_public_snapshot()의 결과다. 칸 하나라도 틀리면 null(홈은 구역을 숨긴다).
 * - 알려진 칸만 새 객체로 옮긴다. 다른 키가 섞여 와도 버린다(선수 번호·토큰·이름·위치는 계약에 없다).
 */
import type { HomeStravaData } from "@/components/home-strava";

export const STRAVA_SPORT_TYPES = ["Ride", "MountainBikeRide", "GravelRide", "EBikeRide", "EMountainBikeRide", "VirtualRide"] as const;
export type StravaSportType = (typeof STRAVA_SPORT_TYPES)[number];

export type StravaPublicActivity = {
  id: string;
  date: string;
  sportType: StravaSportType;
  distanceM: number;
  movingTimeS: number;
  elevationGainM: number;
  avgSpeedKmh: number | null;
};
export type StravaPublicDay = { date: string; rideM: number; goalMet: boolean };
export type StravaPublicSnapshot = {
  state: "ok" | "stale";
  from: string;
  to: string;
  syncedAt: string;
  todayRidden: boolean;
  summary: { rideM: number; rideDays: number; movingTimeS: number; elevationGainM: number; avgSpeedKmh: number | null };
  days: StravaPublicDay[];
  activities: StravaPublicActivity[];
  activitiesTruncated: boolean;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[1-9]\d{0,19}$/;
const GOAL_M = 38_500;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const isSpeed = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 200);
function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const isSport = (v: unknown): v is StravaSportType => typeof v === "string" && (STRAVA_SPORT_TYPES as readonly string[]).includes(v);

function parseActivity(v: unknown, from: string, to: string): StravaPublicActivity | null {
  if (!isObj(v)) return null;
  const { id, date, sport_type, distance_m, moving_time_s, elevation_gain_m, avg_speed_kmh, strava_url } = v;
  if (typeof id !== "string" || !ID.test(id)) return null;
  if (!isDate(date) || date < from || date > to) return null;
  if (!isSport(sport_type)) return null;
  if (!isInt(distance_m, 2_000_000) || !isInt(moving_time_s, 2_592_000) || !isInt(elevation_gain_m, 100_000)) return null;
  if (!isSpeed(avg_speed_kmh)) return null;
  if (strava_url !== `https://www.strava.com/activities/${id}`) return null;
  return { id, date, sportType: sport_type, distanceM: distance_m, movingTimeS: moving_time_s, elevationGainM: elevation_gain_m, avgSpeedKmh: avg_speed_kmh };
}

/** 공개 함수 결과 → 계약 r2. 하나라도 틀리면 null. */
export function parseStravaPublic(raw: unknown): StravaPublicSnapshot | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const { state, period, synced_at, today_ridden, summary, days, activities, activities_truncated } = raw;
  if (state !== "ok" && state !== "stale") return null;
  if (!isObj(period) || !isDate(period.from) || !isDate(period.to) || addDays(period.from, 6) !== period.to) return null;
  const from = period.from;
  const to = period.to;
  if (typeof synced_at !== "string" || !Number.isFinite(Date.parse(synced_at))) return null;
  if (typeof today_ridden !== "boolean" || typeof activities_truncated !== "boolean") return null;
  if (!isObj(summary)) return null;
  const { ride_m, ride_days, moving_time_s, elevation_gain_m, avg_speed_kmh } = summary;
  if (!isInt(ride_m, 14_000_000) || !isInt(ride_days, 7) || !isInt(moving_time_s, 7 * 86_400 * 4) || !isInt(elevation_gain_m, 700_000) || !isSpeed(avg_speed_kmh)) return null;
  if (!Array.isArray(days) || days.length !== 7) return null;
  const outDays: StravaPublicDay[] = [];
  for (let i = 0; i < 7; i++) {
    const d = days[i];
    if (!isObj(d) || d.date !== addDays(from, i) || !isInt(d.ride_m, 14_000_000) || d.goal_met !== d.ride_m >= GOAL_M) return null;
    outDays.push({ date: d.date as string, rideM: d.ride_m, goalMet: d.goal_met as boolean });
  }
  if (!Array.isArray(activities) || activities.length === 0 || activities.length > 100) return null;
  const outActs: StravaPublicActivity[] = [];
  for (const a of activities) {
    const p = parseActivity(a, from, to);
    if (!p) return null;
    outActs.push(p);
  }
  if (new Set(outActs.map((a) => a.id)).size !== outActs.length) return null;
  // 목록이 잘리지 않았으면 합계·날짜별 값과 목록이 맞아야 한다(서로 다른 값을 화면에 보이지 않게).
  if (!activities_truncated) {
    if (outActs.reduce((s, a) => s + a.distanceM, 0) !== ride_m) return null;
    for (const d of outDays) if (outActs.filter((a) => a.date === d.date).reduce((s, a) => s + a.distanceM, 0) !== d.rideM) return null;
    if (today_ridden !== outActs.some((a) => a.date === to)) return null;
  }
  return {
    state,
    from,
    to,
    syncedAt: new Date(synced_at).toISOString(),
    todayRidden: today_ridden,
    summary: { rideM: ride_m, rideDays: ride_days, movingTimeS: moving_time_s, elevationGainM: elevation_gain_m, avgSpeedKmh: avg_speed_kmh },
    days: outDays,
    activities: outActs,
    activitiesTruncated: activities_truncated,
  };
}

/**
 * 홈 화면 입력(HomeStravaData = 계약 r1 모양, Front 통합본)으로 옮긴다.
 * 화면은 7일 합계·막대를 서버 집계(summary·days)로 그리고 활동 목록은 '최근 공개 활동'(최대 20개)에만 쓴다.
 * 그래서 목록이 잘린 값(activitiesTruncated)도 합계가 바뀌지 않아 숨기지 않는다(Codex-master msg_28af6656b520).
 * 링크는 활동 번호로 다시 만든다(parse가 https://www.strava.com/activities/{id} 일치를 이미 확인).
 */
export function toHomeStravaData(s: StravaPublicSnapshot | null): HomeStravaData | null {
  if (!s) return null;
  return {
    v: 1,
    state: s.state,
    period: { from: s.from, to: s.to },
    synced_at: s.syncedAt,
    today_ridden: s.todayRidden,
    summary: { ride_m: s.summary.rideM, ride_days: s.summary.rideDays, moving_time_s: s.summary.movingTimeS, elevation_gain_m: s.summary.elevationGainM, avg_speed_kmh: s.summary.avgSpeedKmh },
    days: s.days.map((d) => ({ date: d.date, ride_m: d.rideM, goal_met: d.goalMet })),
    activities: s.activities.map((a) => ({ id: a.id, date: a.date, sport_type: a.sportType, distance_m: a.distanceM, moving_time_s: a.movingTimeS, elevation_gain_m: a.elevationGainM, avg_speed_kmh: a.avgSpeedKmh, strava_url: `https://www.strava.com/activities/${a.id}` })),
  };
}
