/**
 * HOME-08 관리자 직접 입력 화면(F2)의 값 형식과 표시 도우미.
 * - 조회 값 형식과 안내 문구는 B2(BE-HOME08-B2-TRAINING-SERVER-20261202 §4, src/server/training/admin-core.ts)를 그대로 쓴다.
 *   화면이 따로 정의하지 않는다(한 곳 관리). admin-core는 순수 판정부라 화면에서 가져와도 서버 연결이 끌려오지 않는다.
 * - 화면은 서버나 DB를 직접 부르지 않는다. 서버 동작은 page.tsx가 actions.ts에서 받아 넘긴다.
 */
import {
  TRAINING_NOTICE_TEXT, TRAINING_NOTICES, type TrainingAdminOverview, type TrainingContent, type TrainingEntry,
  type TrainingEvent, type TrainingFormState, type TrainingNotice,
} from "@/server/training/admin-core";

export type { TrainingAdminOverview, TrainingFormState, TrainingNotice };
export type TrainingAdminContent = TrainingContent;
export type TrainingAdminEntry = TrainingEntry;
export type TrainingAdminEvent = TrainingEvent;

/** B2 서버 동작 모양: useActionState용 (이전 상태, 양식 값) → 다음 상태. 성공하면 서버가 화면을 다시 그리고 이동한다. */
export type TrainingAdminAction = (prev: TrainingFormState, formData: FormData) => Promise<TrainingFormState>;
export type TrainingAdminActions = Partial<Record<
  "setEntry" | "clearEntry" | "setStartDate" | "approve" | "reject" | "withdraw" | "republish",
  TrainingAdminAction
>>;

/** 정수 m → km 글(부동소수 없이, 소수 최대 3자리, 끝 0 제거). 38500 → "38.5", 400000 → "400" */
export function metersToKm(m: number): string {
  if (!Number.isSafeInteger(m) || m < 0) return "";
  const whole = Math.floor(m / 1000);
  const frac = String(m % 1000).padStart(3, "0").replace(/0+$/, "");
  return frac ? `${whole.toLocaleString("ko-KR")}.${frac}` : whole.toLocaleString("ko-KR");
}

/** 입력칸 기본값용(쉼표 없음). */
export function metersToKmInput(m: number): string {
  return metersToKm(m).replace(/,/g, "");
}

/** "2027-01-15" → "2027. 1. 15." 형식이 아니면 원문 그대로 */
export function dateText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[1]}. ${Number(m[2])}. ${Number(m[3])}.` : iso;
}

/** timestamptz → KST "2027. 1. 15. 07:40". 관리자 화면 전용(공개 화면은 날짜만) */
export function kstDateTimeText(at: string): string {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return at;
  const k = new Date(ms + 9 * 3_600_000).toISOString(); // KST는 서머타임이 없다
  return `${dateText(k.slice(0, 10))} ${k.slice(11, 16)}`;
}

/** timestamptz → KST 날짜 "2027. 1. 15." (UTC 날짜를 자르면 KST 0~9시에 하루 앞 날짜가 된다) */
export function kstDateText(at: string): string {
  return Number.isNaN(Date.parse(at)) ? at : kstDateTimeText(at).slice(0, -6);
}

export const EVENT_LABEL: Record<string, string> = {
  entry_set: "기록 입력",
  entry_clear: "기록 지움",
  start_date_set: "훈련 시작일 변경",
  snapshot_created: "승인 대기 값 생성",
  snapshot_approved: "승인(홈 반영)",
  snapshot_rejected: "반려",
  snapshot_withdrawn: "공개 중단",
  snapshot_superseded: "새 값으로 교체",
};

export const isTrainingNotice = (v: unknown): v is TrainingNotice =>
  typeof v === "string" && (TRAINING_NOTICES as readonly string[]).includes(v);

/** 안내 한 줄: B2 문구 + 색 구분(글로도 구분되므로 색 단독 아님). */
export function trainingNoticeView(v: unknown): { tone: "info" | "error"; text: string } | null {
  if (!isTrainingNotice(v)) return null;
  return { tone: v === "saved" || v === "unchanged" ? "info" : "error", text: TRAINING_NOTICE_TEXT[v] };
}

export const REASON_MAX = 500;
export const KM_MAX = 400;
