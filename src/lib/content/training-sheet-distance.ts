/**
 * 홈 훈련 누적 거리(Google 시트) 공개 계약 r2 — 타입(BE-TRAINING-SHEET-DISTANCE-CONTRACT-20261211).
 * - 공개 쪽에는 누적 거리 숫자(정수 미터) 하나만 넘긴다. 시트 주소·셀·이름표·기준 시각·실패 이유는 넘기지 않는다.
 * - 보여 줄 수 없으면(조회 실패·시간 초과·빈 값·음수·숫자 아님·단위 불일치·상한 초과). 0은 유효한 실적이라 { totalMeters: 0 } 서버 진입점이 null을 준다.
 */
export type TrainingSheetDistance = { totalMeters: number };

const sheetKmFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });

export function sheetKmOf(value: TrainingSheetDistance | null | undefined): number | null {
  const meters = value?.totalMeters;
  return typeof meters === "number" && Number.isSafeInteger(meters) && meters >= 0 ? meters / 1000 : null;
}

export function formatTrainingSheetDistance(value: TrainingSheetDistance | null | undefined): string | null {
  const km = sheetKmOf(value);
  return km === null ? null : sheetKmFormat.format(km);
}

/** 공개 값 모양 확인: 0 이상 안전 정수 미터, 다른 키 없음 */
export function isTrainingSheetDistance(v: unknown): v is TrainingSheetDistance {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  const m = (v as { totalMeters?: unknown }).totalMeters;
  return keys.length === 1 && keys[0] === "totalMeters" && Number.isSafeInteger(m) && (m as number) >= 0;
}
