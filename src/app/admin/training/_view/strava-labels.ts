/**
 * FRONT-STRAVA-ADMIN: 훈련 관리자 화면 Strava 구역의 화면 모델(순수, 시험 대상).
 * 근거: Design 시안 DESIGN-STRAVA-ADMIN-PROTO-20261209(3·4·6·7절), Backend BE-STRAVA-ADMIN-IMPL(loadAdminView·strava_admin_status·overview 모양).
 * 금지선(결정 DEC-STRAVA-ADMIN-ONLY)
 * - 이 값은 관리자 본인 화면에서만 쓴다. 직접 입력 양식(날짜·거리 칸)에 넣지 않는다(자동 채우기 0).
 * - 판정 순서: storageReady → keysReady → state(시안 7절 2). 다른 관리자 연결(connected_other)은 숫자 없이 상태만.
 * - Strava 원본 링크는 고정 주소 https://www.strava.com/activities/<숫자>만 그린다.
 */
import { STRAVA_SPORT_LABEL, isStravaSportType, type AdminView } from "@/server/strava/core";

const KST_MS = 9 * 3_600_000;
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"] as const;
const STRAVA_ACTIVITY_URL = /^https:\/\/www\.strava\.com\/activities\/\d{1,20}$/;

export type ManualState = "same" | "diff" | "missing" | "rest";
export type StravaActivityView = { id: string; km: string; kind: string; time: string; elevation: string; url: string | null };
export type StravaDayView = { date: string; label: string; manual: ManualState; manualKm: string | null; diffKm: string | null; activities: StravaActivityView[] };
export type StravaSummaryView = { days: number; rideKm: string; rideCount: number; lastReceived: string; missingCount: number; missingText: string };
export type StravaDataView = { summary: StravaSummaryView | null; days: StravaDayView[] } | null;

/** 연결한 본인 상태 공통(요약·목록·지금 받기·끊기) */
type Own = {
  data: StravaDataView;
  /** 다음에 받을 수 있는 때까지 남은 분(null이면 지금 받기 가능) */
  waitMinutes: number | null;
  /** 호출 한도 때문에 쉬는 중 */
  rateLimited: boolean;
  lastSyncText: string | null;
};

export type StravaPanelModel =
  | { kind: "error" }
  | { kind: "storage_not_ready" }
  | { kind: "keys_missing" }
  | { kind: "not_connected" }
  | { kind: "connected_other"; connectedAt: string | null }
  | ({ kind: "connected" | "limited_scope" | "needs_reauth" | "connected_no_keys" } & Own);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** 1자리 km, 끝의 .0은 뺀다("14km", "27.4km") */
export function kmText(meters: number): string {
  const v = Math.round(meters / 100) / 10;
  return `${Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)}km`;
}

/** "2026-12-09" → "12. 9. (수)" */
export function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${Number(m[2])}. ${Number(m[3])}. (${WEEKDAY[wd]})`;
}

/** "2026-12-06" → "12. 6." */
export function shortDate(iso: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[1])}. ${Number(m[2])}.` : iso;
}

/** timestamptz → KST "12. 9. 08:42" */
export function shortDateTime(at: string): string {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return at;
  const k = new Date(ms + KST_MS).toISOString();
  return `${shortDate(k.slice(0, 10))} ${k.slice(11, 16)}`;
}

/** 초 → "1:18:22" */
export function durationText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${h}:${mm}:${ss}`;
}

function parseManual(v: unknown): { state: ManualState; meters: number | null; diff: number | null } {
  if (!isObj(v)) return { state: "missing", meters: null, diff: null };
  const s = v.state;
  const state: ManualState = s === "same" || s === "diff" || s === "rest" ? s : "missing";
  return { state, meters: num(v.meters), diff: num(v.diff_m) };
}

function parseActivity(v: Record<string, unknown>): StravaActivityView | null {
  const id = str(v.activity_id);
  const dist = num(v.distance_m);
  if (!id || dist === null) return null;
  const url = str(v.strava_url);
  const sport = v.sport_type;
  return {
    id,
    km: kmText(dist),
    kind: isStravaSportType(sport) ? STRAVA_SPORT_LABEL[sport] : "자전거",
    time: durationText(num(v.moving_time_s) ?? 0),
    elevation: `상승 ${Math.round(num(v.elevation_gain_m) ?? 0)}m`,
    url: url && STRAVA_ACTIVITY_URL.test(url) ? url : null,
  };
}

/** overview.items(시작 시각 최신순)를 date_local로 묶는다. 공개 기록 비교는 그날 첫 줄 값 한 번만(서버 설명과 같음). */
export function parseOverview(ov: Record<string, unknown> | null): StravaDataView {
  if (!ov || ov.ok !== true) return null;
  const days: StravaDayView[] = [];
  for (const raw of Array.isArray(ov.items) ? ov.items : []) {
    if (!isObj(raw)) continue;
    const date = str(raw.date_local);
    const act = parseActivity(raw);
    if (!date || !act) continue;
    let day = days.find((d) => d.date === date);
    if (!day) {
      const m = parseManual(raw.manual);
      day = {
        date,
        label: dayLabel(date),
        manual: m.state,
        manualKm: m.meters === null ? null : kmText(m.meters),
        diffKm: m.diff === null ? null : kmText(Math.abs(m.diff)),
        activities: [],
      };
      days.push(day);
    }
    day.activities.push(act);
  }
  const s = isObj(ov.summary) ? ov.summary : null;
  const missing = s && Array.isArray(s.missing_days) ? s.missing_days.filter((d): d is string => typeof d === "string") : [];
  const last = s ? str(s.last_received_at) : null;
  const rideKm = s ? num(s.ride_km) : null;
  const summary: StravaSummaryView | null = s
    ? {
        days: num(s.days) ?? 7,
        rideKm: `${rideKm === null ? "0" : Number.isInteger(rideKm) ? rideKm.toFixed(0) : rideKm.toFixed(1)}km`,
        rideCount: num(s.ride_count) ?? 0,
        lastReceived: last ? shortDateTime(last) : "아직 없음",
        missingCount: missing.length,
        missingText: missing.length === 0 ? "0일" : `${missing.length}일 (${missing.map(shortDate).join(", ")})`,
      }
    : null;
  return { summary, days };
}

function ownState(view: Extract<AdminView, { status: "ok" }>, now: number): Own {
  const c = view.connection;
  const next = str(c.next_fetch_at);
  const nextMs = next ? Date.parse(next) : NaN;
  const waitMinutes = Number.isFinite(nextMs) && nextMs > now ? Math.ceil((nextMs - now) / 60_000) : null;
  const rl = str(c.rate_limited_until);
  const rlMs = rl ? Date.parse(rl) : NaN;
  const lastSync = str(c.last_sync_at);
  return {
    data: parseOverview(view.overview),
    waitMinutes,
    rateLimited: Number.isFinite(rlMs) && rlMs > now,
    lastSyncText: lastSync ? shortDateTime(lastSync) : null,
  };
}

/** 판정 순서: storageReady → keysReady → state. */
export function stravaPanelModel(view: AdminView, now: number = Date.now()): StravaPanelModel {
  if (view.status !== "ok") return { kind: "error" };
  if (!view.storageReady) return { kind: "storage_not_ready" };
  const state = view.connection.state;
  if (state === "connected_other") return { kind: "connected_other", connectedAt: str(view.connection.connected_at) };
  const own = state === "connected" || state === "limited_scope" || state === "needs_reauth";
  if (!view.keysReady) return own ? { kind: "connected_no_keys", ...ownState(view, now) } : { kind: "keys_missing" };
  if (!own) return { kind: "not_connected" };
  return { kind: state, ...ownState(view, now) };
}

/** 위쪽 결과 안내(?strava=코드). 시안 7절 3의 21개 코드. 성공·안내는 기본(파랑), 다시 시도는 오류, 설정·권한은 경고. */
export type StravaResultNotice = { tone: "info" | "warning" | "error"; text: string };
const RETRY_FAIL = "Strava 연결을 마치지 못했습니다. 잠시 뒤 다시 해 주세요";
const BAD_REQUEST = "요청을 처리하지 못했습니다. 화면을 새로 고친 뒤 다시 해 주세요(연결 끊기는 사유를 적어 주세요)";
export const STRAVA_RESULT_NOTICES: Readonly<Record<string, StravaResultNotice>> = Object.freeze({
  connected: { tone: "info", text: "Strava에 연결했습니다" },
  limited_scope: { tone: "info", text: "Strava에 연결했지만 '나만 보기' 활동은 받지 못합니다" },
  disconnected: { tone: "info", text: "Strava 연결을 끊고 받은 기록을 지웠습니다" },
  synced: { tone: "info", text: "새 기록을 받았습니다" },
  skipped_recent: { tone: "info", text: "방금 받아서 새로 받지 않았습니다" },
  cancelled: { tone: "info", text: "Strava 연결을 하지 않았습니다" },
  invalid_state: { tone: "error", text: "연결 시간이 지났습니다. 다시 연결해 주세요" },
  exchange_failed: { tone: "error", text: RETRY_FAIL },
  failed: { tone: "error", text: RETRY_FAIL },
  unexpected: { tone: "error", text: RETRY_FAIL },
  conflict: { tone: "error", text: "다른 곳에서 먼저 바꿨습니다. 새로 불러온 뒤 다시 해 주세요" },
  rate_limited: { tone: "warning", text: "잠시 뒤 다시 받습니다" },
  invalid_request: { tone: "error", text: BAD_REQUEST },
  disconnect_invalid: { tone: "error", text: BAD_REQUEST },
  not_ready: { tone: "warning", text: "서버 설정이 끝나야 연결할 수 있습니다" },
  keys_missing: { tone: "warning", text: "Strava 키를 먼저 넣어 주세요" },
  scope_missing: { tone: "warning", text: "활동 읽기 허락이 없어 연결하지 않았습니다. 허락 화면에서 체크를 풀지 말고 다시 연결해 주세요" },
  needs_reauth: { tone: "warning", text: "Strava 허락이 끝났습니다. 다시 연결해 주세요" },
  not_connected: { tone: "warning", text: "Strava가 연결되어 있지 않습니다" },
  denied: { tone: "warning", text: "승인된 관리자만 할 수 있습니다" },
  connected_other: { tone: "warning", text: "다른 관리자가 이미 연결했습니다" },
});

/** 허용 목록 밖 값(직접 친 주소 등)은 아무것도 보이지 않는다. */
export function stravaResultNotice(code: unknown): StravaResultNotice | null {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(STRAVA_RESULT_NOTICES, code) ? (STRAVA_RESULT_NOTICES[code] ?? null) : null;
}
