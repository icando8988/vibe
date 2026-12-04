/**
 * HOME-08 승인 훈련 기록 공개 읽기 — 순수 판정부(B2 r2, BE-HOME08-ADMIN-MANUAL-CONTRACT-R2 §1·§4).
 * - DB 함수 public.training_public_snapshot()(anon·authenticated 실행) 한 번만 부른다. 표를 직접 읽지 않는다.
 * - 돌려받은 값에서 계약 r2의 공개 7개 필드만 골라 새 객체로 만든다. 다른 키는 버린다.
 *   r1의 updatedAt(정확한 시각)은 r2 공개 응답에 없다. 들어와도 버리고 내보내지 않는다.
 * - stale은 DB가 now() 기준으로 정한 참거짓을 그대로 쓴다(36시간 판정을 여기서 다시 하지 않는다).
 * - 형식이 틀리거나, 오류·예외가 나거나, 연결 설정이 없으면 null(홈은 카드만 숨기고 다른 구역은 그대로).
 * - 반환 모양은 공개 계산 모듈 r2의 TrainingPublicSource(FRONT-HOME08-R2-PUBLIC-COMPAT)와 같다.
 *   날짜와 stale 조합, 미래, T3 판정은 모듈 trainingCard()가 한다. 여기서는 모양과 달력 날짜만 본다.
 */
import type { TrainingPublicSource, TrainingToday } from "@/lib/content/training-public";

export const TRAINING_PUBLIC_RPC = "training_public_snapshot";

export type TrainingPublicRpcClient = {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMeters = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
/** 형식만이 아니라 달력에 있는 날짜인지도 본다(2027-02-30 거절). */
const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

function parseToday(v: unknown): TrainingToday | null | undefined {
  if (v === null) return null;
  if (!isObj(v) || !isDate(v.date)) return undefined;
  if (v.kind === "rest") return { date: v.date, kind: "rest" };
  if (v.kind === "distance" && isMeters(v.meters)) return { date: v.date, kind: "distance", meters: v.meters };
  return undefined;
}

/** 공개 함수 결과 → 계약 r2 7개 필드. 하나라도 형식이 틀리면 null. */
export function parseTrainingPublicSource(raw: unknown): TrainingPublicSource {
  if (!isObj(raw)) return null;
  const { approvedAt, trainingStartDate, totalMeters, updatedOn, stale, source } = raw;
  if (!isDate(approvedAt)) return null;
  if (!(trainingStartDate === "TBD" || isDate(trainingStartDate))) return null;
  if (!isMeters(totalMeters)) return null;
  if (!isDate(updatedOn)) return null;
  if (typeof stale !== "boolean") return null;
  if (source !== "admin_manual") return null;
  const today = parseToday(raw.today);
  if (today === undefined) return null;
  return { approvedAt, trainingStartDate, totalMeters, today, updatedOn, stale, source };
}

/** 읽기 실패는 모두 null로 바꾼다(예외를 홈으로 올리지 않는다). */
export async function loadTrainingPublicSource(getClient: () => TrainingPublicRpcClient | null): Promise<TrainingPublicSource> {
  try {
    const client = getClient();
    if (!client) return null;
    const { data, error } = await client.rpc(TRAINING_PUBLIC_RPC);
    if (error) return null;
    return parseTrainingPublicSource(data);
  } catch {
    return null;
  }
}
