/**
 * HOME-STRAVA(12-11, 주인님 "할 수 있는 거 다 해서 고급지고 럭셔리하게 정리해서 노출해", AGY-design 시안 DESIGN-HOME-STRAVA-LUXURY-20261211).
 * 공개 홈 '숫자로 보는 도전' 아래 Strava 최근 7일 기록 쇼케이스.
 * - 입력은 Claude-back 공개 계약 r1(BE-STRAVA-PUBLIC-CONTRACT-20261211, strava_public_snapshot) 모양 그대로다. page가 서버 읽기 결과를 넘기고, 없으면 null → 구역 없음.
 * - 7일 합계·막대는 서버 집계(summary·days)로 그린다. activities는 최대 20건에서 잘릴 수 있어 '최근 공개 활동' 목록에만 쓴다.
 * - 연결 끊김·공개 꺼짐은 서버가 null. 갱신 지연(stale)은 마지막 값과 안내 띠, 오늘 기록 없음(today_ridden=false)은 안내 한 줄.
 * - Strava 표기 규칙: 활동마다 'View on Strava' 링크(https://www.strava.com/activities/{id}와 일치할 때만), 아래에 Powered by Strava 로고.
 * - 이 부품은 그리기만 한다: DB·fetch 없음(tests/server/strava-boundary.test.ts).
 */

import { Fragment, type CSSProperties } from "react";

export type HomeStravaActivity = {
  /** Strava 활동 번호(숫자 글자). */
  id: string;
  /** 활동 날짜(한국 날짜, YYYY-MM-DD). */
  date: string;
  sport_type: string;
  distance_m: number;
  moving_time_s: number;
  elevation_gain_m: number;
  avg_speed_kmh: number | null;
  strava_url: string;
};

/** 공개 계약 r1 모양(칸 이름 그대로). */
export type HomeStravaData = {
  v: 1;
  state: "ok" | "stale";
  period: { from: string; to: string };
  synced_at: string;
  today_ridden: boolean;
  summary: { ride_m: number; ride_days: number; moving_time_s: number; elevation_gain_m: number; avg_speed_kmh: number | null };
  days: readonly { date: string; ride_m: number; goal_met: boolean }[];
  activities: readonly HomeStravaActivity[];
};

export const HOME_STRAVA_DAILY_GOAL_KM = 38.5;
const DAYS = 7;
const MAX_DAY_CARDS = 4;
/** '최근 공개 활동'은 최신 20개까지(서버 목록은 최대 100개) */
const MAX_ACTIVITIES = 20;
const ID_RE = /^\d{1,20}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const SPORT_LABEL: Readonly<Record<string, string>> = Object.freeze({
  Ride: "자전거",
  MountainBikeRide: "산악 자전거",
  GravelRide: "그래블",
  EBikeRide: "전기 자전거",
  EMountainBikeRide: "전기 산악 자전거",
  VirtualRide: "실내 자전거",
});

const km1 = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

function dayIndex(date: unknown): number | null {
  if (typeof date !== "string") return null;
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(t);
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return Math.round(t / 86_400_000);
}
function dateOf(index: number) {
  const d = new Date(index * 86_400_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: WEEKDAY[d.getUTCDay()] ?? "" };
}
const pad = (n: number) => String(n).padStart(2, "0");
const nonNeg = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

function duration(seconds: number) {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}분`;
  return m === 0 ? `${int.format(h)}시간` : `${int.format(h)}시간 ${m}분`;
}
const speedText = (kmh: number | null) => (nonNeg(kmh) ? `${km1.format(kmh)}km/h` : null);
const kmText = (meters: number) => `${km1.format(meters / 1000)}km`;

/** 동기화 시각을 서울 시각 'YYYY년 M월 D일 HH:MM'으로. */
function syncedText(iso: unknown): string | null {
  if (typeof iso !== "string") return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t));
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
  return `${p("year")}년 ${p("month")}월 ${p("day")}일 ${p("hour")}:${p("minute")}`;
}

export type HomeStravaBar = { date: string; label: string; text: string; tone: "goal" | "ride" | "zero"; percent: number };
export type HomeStravaActivityView = { id: string; sport: string; km: string; time: string; elevation: string; speed: string | null; url: string };
export type HomeStravaDayView = { date: string; label: string; km: string; goal: boolean; activities: HomeStravaActivityView[] };
export type HomeStravaView = {
  status: "ok" | "stale";
  todayEmpty: boolean;
  period: string;
  syncedAt: string;
  syncedText: string;
  totalKm: string;
  averageKm: string;
  rideDays: number;
  movingTime: string;
  elevation: string;
  avgSpeed: string | null;
  goalPercent: number;
  bars: HomeStravaBar[];
  chartLabel: string;
  days: HomeStravaDayView[];
};

/**
 * 공개 계약 값 → 화면 값. 판 번호·상태·기간·동기화 시각·요약·7일 칸 중 하나라도 틀리면 null(구역 없음).
 * 활동은 잘못된 줄(기간 밖·번호·종목·숫자·링크 불일치)만 뺀다.
 */
export function buildHomeStravaView(data: HomeStravaData | null | undefined): HomeStravaView | null {
  if (!data || data.v !== 1 || (data.state !== "ok" && data.state !== "stale") || typeof data.today_ridden !== "boolean") return null;
  const end = dayIndex(data.period?.to);
  const start = dayIndex(data.period?.from);
  const synced = syncedText(data.synced_at);
  if (end === null || start !== end - (DAYS - 1) || synced === null) return null;
  const s = data.summary;
  if (!s || !nonNeg(s.ride_m) || !nonNeg(s.moving_time_s) || !nonNeg(s.elevation_gain_m) || !Number.isInteger(s.ride_days) || s.ride_days < 0 || s.ride_days > DAYS || !(s.avg_speed_kmh === null || nonNeg(s.avg_speed_kmh))) return null;
  if (!Array.isArray(data.days) || data.days.length !== DAYS) return null;
  for (let k = 0; k < DAYS; k++) {
    const d = data.days[k]!;
    if (dayIndex(d?.date) !== start + k || !nonNeg(d.ride_m) || typeof d.goal_met !== "boolean") return null;
  }
  const scaleKm = Math.max(60, ...data.days.map((d) => Math.ceil(d.ride_m / 1000 / 10) * 10));
  const bars: HomeStravaBar[] = data.days.map((d, k) => {
    const x = dateOf(start + k);
    const km = d.ride_m / 1000;
    return { date: d.date, label: `${pad(x.m)}.${pad(x.d)}`, text: d.ride_m > 0 ? km1.format(km) : "0", tone: d.ride_m <= 0 ? "zero" : d.goal_met ? "goal" : "ride", percent: d.ride_m > 0 ? Math.max(6, Math.round(km / scaleKm * 1000) / 10) : 0 };
  });
  const dayTotal = new Map(data.days.map((d) => [d.date, d]));
  const acts = (Array.isArray(data.activities) ? data.activities : []).filter((a) => {
    const i = dayIndex(a?.date);
    return i !== null && i >= start && i <= end && typeof a.id === "string" && ID_RE.test(a.id) && Object.hasOwn(SPORT_LABEL, a.sport_type)
      && nonNeg(a.distance_m) && nonNeg(a.moving_time_s) && nonNeg(a.elevation_gain_m) && (a.avg_speed_kmh === null || nonNeg(a.avg_speed_kmh))
      && a.strava_url === `https://www.strava.com/activities/${a.id}`;
  }).slice(0, MAX_ACTIVITIES);
  const perDay = new Map<number, HomeStravaActivity[]>();
  for (const a of acts) {
    const i = dayIndex(a.date)!;
    perDay.set(i, [...(perDay.get(i) ?? []), a]);
  }
  const days: HomeStravaDayView[] = [...perDay.keys()].sort((a, b) => b - a).slice(0, MAX_DAY_CARDS).map((i) => {
    const x = dateOf(i);
    const total = dayTotal.get(`${x.y}-${pad(x.m)}-${pad(x.d)}`)!;
    return {
      date: total.date,
      label: `${x.y}.${pad(x.m)}.${pad(x.d)} (${x.w})`,
      km: kmText(total.ride_m),
      goal: total.goal_met,
      activities: perDay.get(i)!.map((a) => ({ id: a.id, sport: SPORT_LABEL[a.sport_type] ?? "자전거", km: kmText(a.distance_m), time: duration(a.moving_time_s), elevation: `상승 ${int.format(Math.round(a.elevation_gain_m))}m`, speed: speedText(a.avg_speed_kmh), url: a.strava_url })),
    };
  });
  const a0 = dateOf(start);
  const e = dateOf(end);
  return {
    status: data.state,
    todayEmpty: !data.today_ridden,
    period: `최근 7일${"\u00a0"}· ${a0.y}.${pad(a0.m)}.${pad(a0.d)}–${pad(e.m)}.${pad(e.d)}`,
    syncedAt: data.synced_at,
    syncedText: synced,
    totalKm: km1.format(s.ride_m / 1000),
    averageKm: km1.format(s.ride_m / 1000 / DAYS),
    rideDays: s.ride_days,
    movingTime: duration(s.moving_time_s),
    elevation: `${int.format(Math.round(s.elevation_gain_m))}m`,
    avgSpeed: speedText(s.avg_speed_kmh),
    goalPercent: Math.round(HOME_STRAVA_DAILY_GOAL_KM / scaleKm * 1000) / 10,
    bars,
    chartLabel: `최근 7일 하루 주행 거리. ${bars.map((b) => `${b.label} ${b.text}km`).join(", ")}. 하루 목표 ${km1.format(HOME_STRAVA_DAILY_GOAL_KM)}km.`,
    days,
  };
}

type Vars = CSSProperties & Record<`--${string}`, string>;

/** 요약 수치를 띄어쓰기마다, 숫자와 단위("1,760"+"m")마다 덩어리로 묶는다. 아주 좁은 칸에서도 덩어리 안("7시간", "1,760")에서는 끊기지 않는다. */
function Chunks({ text }: { text: string }) {
  const words = text.split(" ");
  return (
    <span className="ds-hs-num">
      {words.map((w, i) => {
        const m = /^([\d,.]+)([^\d,.]+)$/.exec(w);
        const sep = i < words.length - 1 ? " " : "";
        return m && /[a-z]/i.test(m[2]!) ? <Fragment key={i}><span>{m[1]}</span><span>{m[2]}</span>{sep}</Fragment> : <Fragment key={i}><span>{w}</span>{sep}</Fragment>;
      })}
    </span>
  );
}

/** 공개 홈 Strava 쇼케이스. view가 없으면 아무것도 그리지 않는다. */
export function HomeStrava({ view }: { view: HomeStravaView | null }) {
  if (!view) return null;
  const stale = view.status === "stale";
  return (
    <section className="ds-hs" aria-labelledby="home-strava-title">
      <div className="ds-hs-head">
        <div className="ds-hs-head-text">
          <p className="ds-hs-eyebrow" lang="en">Pre-voyage{"\u00a0"}· Strava telemetry</p>
          <h3 id="home-strava-title" className="ds-hs-title">최근 Strava 주행 기록</h3>
          <p className="ds-hs-period">{view.period}{"\u00a0"}· 하루 목표 {km1.format(HOME_STRAVA_DAILY_GOAL_KM)}km</p>
        </div>
        <p className={`ds-hs-status${stale ? " ds-hs-status--stale" : view.todayEmpty ? " ds-hs-status--idle" : ""}`}>
          <span className="ds-hs-dot" aria-hidden="true" />
          {stale ? "갱신 지연" : view.todayEmpty ? "오늘 주행 대기" : "동기화 정상"}
        </p>
      </div>
      {stale ? <p className="ds-hs-banner"><strong><time dateTime={view.syncedAt}>{view.syncedText}</time> 기준</strong> 최신 동기화가 늦어 마지막 기록을 보여 드립니다.</p> : null}
      <div className="ds-hs-top">
        <div className="ds-hs-panel ds-hs-summary">
          <p className="ds-hs-hero-label">최근 7일 누적 주행</p>
          <p className="ds-hs-hero-val">{view.totalKm}<small>km</small></p>
          <p className="ds-hs-hero-sub">하루 평균 {view.averageKm}km{"\u00a0"}· 목표 {km1.format(HOME_STRAVA_DAILY_GOAL_KM)}km</p>
          <dl className="ds-hs-kpis">
            <div className="ds-hs-kpi"><dt>주행한 날</dt><dd><Chunks text={`${view.rideDays}일 / 7일`} /></dd></div>
            <div className="ds-hs-kpi"><dt>이동 시간</dt><dd><Chunks text={view.movingTime} /></dd></div>
            <div className="ds-hs-kpi"><dt>획득 고도</dt><dd><Chunks text={view.elevation} /></dd></div>
            <div className="ds-hs-kpi"><dt>평균 속도</dt><dd><Chunks text={view.avgSpeed ?? "기록 없음"} /></dd></div>
          </dl>
        </div>
        <div className="ds-hs-panel ds-hs-rhythm">
          <div className="ds-hs-rhythm-head">
            <h4>하루 주행 리듬</h4>
            <span className="ds-hs-goal-tag">하루 목표 {km1.format(HOME_STRAVA_DAILY_GOAL_KM)}km</span>
          </div>
          <div className="ds-hs-chart" role="img" aria-label={view.chartLabel} style={{ "--hs-goal-n": String(view.goalPercent / 100) } as Vars}>
            <div className="ds-hs-plot" aria-hidden="true">
              <span className="ds-hs-goal-line" />
              {view.bars.map((b) => (
                <div key={b.date} className={`ds-hs-bar-col is-${b.tone}`} style={{ "--hs-h": `${b.percent}%` } as Vars}>
                  <span className="ds-hs-bar-day">{b.label}</span>
                  <span className="ds-hs-bar-track"><span className="ds-hs-bar" /></span>
                  <span className="ds-hs-bar-num">{b.text}</span>
                </div>
              ))}
            </div>
            <div className="ds-hs-axis" aria-hidden="true">
              {view.bars.map((b) => <span key={b.date}>{b.label}</span>)}
            </div>
          </div>
        </div>
      </div>
      <div className="ds-hs-days">
        <h4 className="ds-hs-days-title">최근 공개 활동</h4>
        {view.todayEmpty && view.days.length > 0 ? <p className="ds-hs-empty-note">오늘은 아직 기록된 주행이 없습니다.</p> : null}
        {view.days.length === 0 ? <p className="ds-hs-empty-note">최근 7일 동안 공개된 주행이 없습니다.</p> : null}
        {view.days.map((d) => (
          <article key={d.date} className="ds-hs-day" aria-label={`${d.label} 주행 ${d.km}`}>
            <div className="ds-hs-day-top">
              <time className="ds-hs-day-date" dateTime={d.date}>{d.label}</time>
              <span className="ds-hs-day-sum">{d.km}{d.goal ? <span className="ds-hs-goal-pill">목표 달성</span> : null}</span>
            </div>
            <ul className="ds-hs-acts">
              {d.activities.map((a) => (
                <li key={a.id} className="ds-hs-act">
                  <div className="ds-hs-act-main">
                    <p className="ds-hs-act-title"><span className="ds-hs-type">{a.sport}</span> <span className="ds-hs-act-name">{a.km}</span></p>
                    <p className="ds-hs-act-meta"><span>{a.time}</span> <span>{a.elevation}</span>{a.speed ? <> <span>{a.speed}</span></> : null}</p>
                  </div>
                  <a className="ds-hs-link" href={a.url} target="_blank" rel="noopener noreferrer"><span lang="en">View on Strava</span><span className="ds-visually-hidden">{` ${d.label} ${a.sport} ${a.km} 활동, 새 창`}</span></a>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <div className="ds-hs-foot">
        <p><time dateTime={view.syncedAt}>{view.syncedText}</time> 동기화 기준</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- Strava 공식 로고 그대로(크기 고정 SVG) */}
        <img className="ds-hs-brand" src="/images/strava/api_logo_pwrdBy_strava_horiz_orange.svg" alt="Powered by Strava" width="217" height="22" />
      </div>
    </section>
  );
}
