/**
 * 홈 훈련 누적 거리(Google 시트) 공개 읽기 — 순수 판정부(계약 BE-TRAINING-SHEET-DISTANCE-CONTRACT-20261211 r2).
 * - 주인님이 링크 읽기로 공개해 둔 시트의 A6:B6 두 칸만 읽는다(A6 이름표 「누적 거리(km)」, B6 누적 km). 다른 행·열은 요청하지 않는다.
 *   인증 정보 없이 Google 시각화 조회 주소(gviz, out:json, headers=0)를 쓴다. 시트 공유 설정은 바꾸지 않는다.
 * - 이름표가 정확히 맞고 값이 숫자 칸일 때만 km → 정수 미터로 바꿔 공개한다(단위 확인).
 * - 숫자 0은 유효한 실적이다(r2, Master msg_73b73e7f9d9a): { totalMeters: 0 }으로 공개한다.
 * - 이유를 나눈다(서버 안에서만): 빈 값·음수·숫자 아님·이름표 다름·상한 초과는 시트 상태, HTTP 오류·시간 초과·응답 모양 틀림은 조회 실패.
 *   둘 다 null이고 캐시도 비운다(옛 값으로 대신하지 않음).
 * - 성공 값은 5분 동안만 다시 쓴다(홈을 열 때마다 시트를 부르지 않음). 5분이 지나면 반드시 새로 조회하고, 그 조회가 실패하면 null.
 * - 로그를 남기지 않는다. 공개 값에는 totalMeters 하나만.
 */
import type { TrainingSheetDistance } from "@/lib/content/training-sheet-distance";

export const TRAINING_SHEET_ID = "1PUV0ujhhp9gAkgS6DcEo_wznF2PHYe0boATIaHc_rpA";
const TRAINING_SHEET_GID = 100341977;
export const TRAINING_SHEET_RANGE = "A6:B6";
export const TRAINING_SHEET_LABEL = "누적 거리(km)";
export const TRAINING_SHEET_URL = `https://docs.google.com/spreadsheets/d/${TRAINING_SHEET_ID}/gviz/tq?tqx=out:json&headers=0&gid=${TRAINING_SHEET_GID}&range=${TRAINING_SHEET_RANGE}`;
export const TRAINING_SHEET_TIMEOUT_MS = 3_000;
export const TRAINING_SHEET_FRESH_MS = 5 * 60_000;
/** 상한 100,000km(목표 38,500km의 두 배 넘게 넉넉히). 넘으면 잘못된 값으로 본다. */
export const TRAINING_SHEET_MAX_KM = 100_000;

/** 시트 상태 이유(null) */
export type SheetValueReason = "label_mismatch" | "empty" | "not_number" | "negative" | "too_large";
/** 조회 실패 이유(null) */
export type SheetFetchReason = "http_error" | "timeout" | "bad_response";
export type SheetParse = { ok: true; value: TrainingSheetDistance } | { ok: false; reason: SheetValueReason | "bad_response" };
export type SheetLoad = {
  value: TrainingSheetDistance | null;
  reason: "fresh" | "cached" | SheetValueReason | SheetFetchReason;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cellValue = (c: unknown): unknown => (c === null || c === undefined ? null : isObj(c) ? (c.v ?? null) : undefined);

/** gviz 응답 글 → 판정. 감싼 글(google.visualization.Query.setResponse(…);)을 벗기고 표 한 줄·두 칸만 본다. */
export function parseTrainingSheetGviz(text: string): SheetParse {
  const open = text.indexOf("setResponse(");
  const close = text.lastIndexOf(");");
  if (open < 0 || close <= open) return { ok: false, reason: "bad_response" };
  let j: unknown;
  try {
    j = JSON.parse(text.slice(open + "setResponse(".length, close));
  } catch {
    return { ok: false, reason: "bad_response" };
  }
  if (!isObj(j) || j.status !== "ok" || !isObj(j.table)) return { ok: false, reason: "bad_response" };
  const { rows, cols } = j.table;
  if (!Array.isArray(rows) || !Array.isArray(cols) || cols.length !== 2) return { ok: false, reason: "bad_response" };
  if (rows.length === 0) return { ok: false, reason: "empty" };
  if (rows.length !== 1 || !isObj(rows[0]) || !Array.isArray(rows[0].c)) return { ok: false, reason: "bad_response" };
  const c = rows[0].c as unknown[];
  const label = cellValue(c[0]);
  const raw = cellValue(c[1]);
  if (label === undefined || raw === undefined) return { ok: false, reason: "bad_response" };
  if (typeof label !== "string" || label.trim() !== TRAINING_SHEET_LABEL) return { ok: false, reason: "label_mismatch" };
  if (raw === null || raw === "") return { ok: false, reason: "empty" };
  if (typeof raw !== "number" || !isObj(cols[1]) || cols[1].type !== "number" || !Number.isFinite(raw)) return { ok: false, reason: "not_number" };
  if (raw < 0) return { ok: false, reason: "negative" };
  if (raw > TRAINING_SHEET_MAX_KM) return { ok: false, reason: "too_large" };
  // 0은 유효(0km). 1m 미만은 반올림해 0이 된다.
  const totalMeters = Math.round(raw * 1000);
  return { ok: true, value: { totalMeters } };
}

export type SheetFetch = (url: string, signal: AbortSignal) => Promise<{ status: number; text: () => Promise<string> }>;
export type SheetCache = {
  value: TrainingSheetDistance | null;
  at: number | null;
  pending: Promise<SheetLoad> | null;
};
export const newSheetCache = (): SheetCache => ({ value: null, at: null, pending: null });

/** 조회 + 판정 + 캐시. 예외를 던지지 않는다. */
export async function loadTrainingSheetDistance(
  fetchSheet: SheetFetch,
  cache: SheetCache,
  now: () => number = Date.now,
  timeoutMs: number = TRAINING_SHEET_TIMEOUT_MS,
): Promise<SheetLoad> {
  const t0 = now();
  if (cache.value && cache.at !== null && t0 - cache.at < TRAINING_SHEET_FRESH_MS) return { value: cache.value, reason: "cached" };
  if (cache.pending) return cache.pending;
  cache.pending = fetchAndCacheTrainingSheetDistance(fetchSheet, cache, t0, timeoutMs).finally(() => {
    cache.pending = null;
  });
  return cache.pending;
}

/** 한 캐시의 동시 요청이 같은 조회와 캐시 갱신을 공유한다. */
async function fetchAndCacheTrainingSheetDistance(
  fetchSheet: SheetFetch,
  cache: SheetCache,
  startedAt: number,
  timeoutMs: number,
): Promise<SheetLoad> {
  const miss = (reason: SheetFetchReason | SheetValueReason): SheetLoad => {
    cache.value = null;
    cache.at = null;
    return { value: null, reason };
  };
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 중단 신호를 무시하는 조회도 3초에 끊는다(경주)
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      ac.abort();
      resolve("timeout");
    }, timeoutMs);
  });
  try {
    const work = (async () => {
      const r = await fetchSheet(TRAINING_SHEET_URL, ac.signal);
      if (r.status !== 200) return null;
      return await r.text();
    })();
    work.catch(() => undefined);
    const body = await Promise.race([work, timeout]);
    if (body === "timeout") return miss("timeout");
    if (body === null) return miss("http_error");
    const p = parseTrainingSheetGviz(body);
    if (!p.ok) return miss(p.reason);
    cache.value = p.value;
    cache.at = startedAt;
    return { value: p.value, reason: "fresh" };
  } catch {
    return miss("http_error");
  } finally {
    clearTimeout(timer);
  }
}
