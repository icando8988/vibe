/**
 * 운영 스위치(D2-a, migration 20261201010000) — 전역/채널 실제 게시 스위치 읽기·변경 서버 경로.
 * - 변경: distribution_set_live_control 1회(write-runner: 검증된 세션 actor → 입력 → service 키 → RPC).
 *   승인된 관리자 여부·버전·같은 상태 무변경의 최종 판단은 DB다. 앱은 형식만 본다. 자동 재전송 없음.
 * - 읽기: distribution_get_live_controls 1회(관리자 확인은 DB).
 * - 켜짐은 게시 허가가 아니다: 앱 env 실행기 스위치, 연결·권리 검사, 선점 조건이 따로 있다.
 * 화면 양식은 D2-d(위치) 결정 뒤. 이 모듈은 rpc-params.ts와 독립이다(공유 파일 수정 최소화).
 */
import type { Form, WriteDeps } from "./content-service";
import { parseExpectedInt, parseReason, type FieldError } from "./validation";
import { runDistributionWrite, type WriteOutcome } from "./write-runner";

/** 켜기/끄기는 "on"|"off" 두 글자만 받는다(체크박스 생략=꺼짐 같은 암묵 해석 없음). */
const isPlainEnabled = (v: unknown): v is "on" | "off" => v === "on" || v === "off";

export const RUNTIME_CONTROL_RPC = Object.freeze({
  set: "distribution_set_live_control",
  get: "distribution_get_live_controls",
} as const);

export const RUNTIME_CONTROL_SCOPES = ["global", "blog", "threads", "instagram"] as const;
export type RuntimeControlScope = (typeof RUNTIME_CONTROL_SCOPES)[number];
/** DB check(char_length(btrim(reason)) between 1 and 500)와 같은 상한 */
export const RUNTIME_CONTROL_REASON_MAX = 500;

export type LiveControl = {
  scope: RuntimeControlScope;
  liveEnabled: boolean;
  version: number;
  reason: string;
  updatedBy: string | null;
  updatedAt: string;
};
export type SetLiveControlResult = { scope: RuntimeControlScope; liveEnabled: boolean; version: number; changed: boolean };

const isScope = (v: unknown): v is RuntimeControlScope => typeof v === "string" && (RUNTIME_CONTROL_SCOPES as readonly string[]).includes(v);
const isPosInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function setLiveControlParams(actorId: string, input: { scope: RuntimeControlScope; enabled: boolean; expectedVersion: number; reason: string }) {
  return { p_actor_id: actorId, p_scope: input.scope, p_enabled: input.enabled, p_expected_version: input.expectedVersion, p_reason: input.reason };
}

export function parseSetLiveControlResult(data: unknown): SetLiveControlResult | null {
  const d = obj(data);
  if (!d || !isScope(d.scope) || typeof d.live_enabled !== "boolean" || !isPosInt(d.version) || typeof d.changed !== "boolean") return null;
  return { scope: d.scope, liveEnabled: d.live_enabled, version: d.version, changed: d.changed };
}

export function parseLiveControls(data: unknown): LiveControl[] | null {
  if (!Array.isArray(data)) return null;
  const out: LiveControl[] = [];
  for (const raw of data) {
    const r = obj(raw);
    if (!r || !isScope(r.scope) || typeof r.live_enabled !== "boolean" || !isPosInt(r.version) || typeof r.reason !== "string" || typeof r.updated_at !== "string") return null;
    if (r.updated_by !== null && typeof r.updated_by !== "string") return null;
    out.push({ scope: r.scope, liveEnabled: r.live_enabled, version: r.version, reason: r.reason, updatedBy: r.updated_by, updatedAt: r.updated_at });
  }
  return out;
}

/**
 * 스위치 변경. 입력: scope, enabled("on"|"off"), expectedVersion(화면에 렌더된 값 그대로), reason(필수, 500자 이하), confirmLiveControl=on.
 * 같은 상태 재요청은 DB가 changed:false로 돌려준다(버전·감사 기록 변화 없음).
 */
export function setLiveControl(deps: WriteDeps, form: Form): Promise<WriteOutcome<SetLiveControlResult>> {
  return runDistributionWrite({
    ...deps,
    validate: () => {
      const errors: FieldError[] = [];
      const scope = form.get("scope");
      const enabledRaw = form.get("enabled");
      const expectedVersion = parseExpectedInt(form.get("expectedVersion"));
      const reason = parseReason(form.get("reason"), true);
      if (!isScope(scope)) errors.push({ field: "scope", rule: "enum" });
      if (!isPlainEnabled(enabledRaw)) errors.push({ field: "enabled", rule: "enum" });
      if (expectedVersion === null) errors.push({ field: "expectedVersion", rule: "expected" });
      const reasonText = reason.ok ? reason.value : null;
      if (!reasonText || [...reasonText.trim()].length > RUNTIME_CONTROL_REASON_MAX) errors.push({ field: "reason", rule: "reason" });
      if (form.get("confirmLiveControl") !== "on") errors.push({ field: "confirmLiveControl", rule: "required" });
      if (errors.length || !isScope(scope) || !isPlainEnabled(enabledRaw) || expectedVersion === null || !reasonText) return { ok: false, errors };
      return { ok: true, value: { scope, enabled: enabledRaw === "on", expectedVersion, reason: reasonText.trim() } };
    },
    fn: RUNTIME_CONTROL_RPC.set,
    params: setLiveControlParams,
    parse: parseSetLiveControlResult,
  });
}

/** 관리자 읽기(입력 없음). */
export function getLiveControls(deps: WriteDeps): Promise<WriteOutcome<LiveControl[]>> {
  return runDistributionWrite({
    ...deps,
    validate: () => ({ ok: true, value: null }),
    fn: RUNTIME_CONTROL_RPC.get,
    params: (actorId: string) => ({ p_actor_id: actorId }),
    parse: parseLiveControls,
  });
}
