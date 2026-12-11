/**
 * 허브 사진 정리(순수, 시험 대상). 배선은 images-service.ts, 매일 정리는 자료실 정리 cron 안의 둘째 단계.
 * - 후보: DB 함수가 계산(어느 원문·미리보기에서도 안 쓰고 올린 지 7일 지난 hub/ 사진). 여기서는 경로 모양만 다시 본다.
 * - 모드 count: 후보 전체 수·크기만 기록하고 지우지 않음(기본, 상한 없음). delete: 하루(UTC) 500 몫은 DB가 다시 확인 때 원자적으로 예약
 *   (겹친 실행에도 합 500 이하). 여기서는 오늘 예약 수로 후보 수를 줄이고,
 *   100개씩 지우기 직전 다시 확인(지우는 중 표시, 그 뒤 저장은 거절) → Storage API로 지움.
 * - 시간 예산(deadlineAt)이 지나면 남은 묶음은 다음 날로. 지우기 실패도 다음 날 다시 후보(게시가 아니라 다시 해도 안전).
 * - 기록: 실행마다 감사 기록 한 줄(숫자만). 파일 이름은 기록하지 않는다.
 */
import { isHubImagePath } from "./images";
import type { HubRpc } from "./core";

export const HUB_IMAGE_CLEANUP = Object.freeze({ minAgeSeconds: 7 * 86400, dailyMax: 500, batch: 100 });
export const CLEANUP_RPC = Object.freeze({
  mode: "publish_hub_image_cleanup_mode",
  candidates: "publish_hub_image_cleanup_candidates",
  stillUnused: "publish_hub_image_still_unused",
  usedToday: "publish_hub_image_cleanup_used_today",
  totals: "publish_hub_image_cleanup_totals",
  record: "publish_hub_record_image_cleanup",
  get: "publish_hub_get_image_cleanup",
  set: "publish_hub_set_image_cleanup_mode",
  /** 공통 원문(20261210160000): 옛 원문 버전 정리. 사진 후보를 고르기 전에, 같은 배타 잠금(4242,1) 안에서 돈다. 없거나 실패해도 사진 정리는 계속. */
  pruneVersions: "publish_hub_prune_versions",
});
export const CLEANUP_MODES = ["off", "count", "delete"] as const;
export type CleanupMode = (typeof CLEANUP_MODES)[number];

export type CleanupDeps = {
  getClient: () => HubRpc | null;
  /** 지운 경로 목록(Storage API 응답의 이름). 실패면 null. */
  remove: (paths: string[]) => Promise<string[] | null>;
  now: () => number;
};
export type CleanupRun =
  | { ok: true; mode: CleanupMode; candidates: number; deleted: number; failed: number; skipped: number; bytes: number; stopped: "time" | "daily_cap" | null; recorded: boolean }
  | { ok: false; code: "not_configured" | "not_installed" | "failed" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const errCode = (e: unknown) => (isObj(e) && typeof e.code === "string" ? e.code : "");
/** 함수가 없을 때(migration 적용 전): Postgres 42883, PostgREST PGRST202. */
const missingFn = (e: unknown) => ["42883", "PGRST202"].includes(errCode(e));

async function rpc(client: HubRpc, fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> {
  try {
    return await client.rpc(fn, args);
  } catch (e) {
    return { data: null, error: e ?? { message: "rpc" } };
  }
}

/** 매일 정리 한 번. 던지지 않는다(부르는 쪽의 다른 단계가 계속 돌도록). */
export async function runHubImageCleanup(deps: CleanupDeps, opts: { deadlineAt: number }): Promise<CleanupRun> {
  const client = deps.getClient();
  if (!client) return { ok: false, code: "not_configured" };
  const m = await rpc(client, CLEANUP_RPC.mode, {});
  if (m.error) return { ok: false, code: missingFn(m.error) ? "not_installed" : "failed" };
  const mode: CleanupMode = (CLEANUP_MODES as readonly unknown[]).includes(m.data) ? (m.data as CleanupMode) : "off";
  const empty = { candidates: 0, deleted: 0, failed: 0, skipped: 0, bytes: 0, stopped: null, recorded: false } as const;
  if (mode === "off") return { ok: true, mode, ...empty };

  // 세기 모드: 상한 없이 후보 전체 수와 크기만 센다(안전장치 3).
  if (mode === "count") {
    const t = await rpc(client, CLEANUP_RPC.totals, { p_min_age_seconds: HUB_IMAGE_CLEANUP.minAgeSeconds });
    if (t.error) return { ok: false, code: missingFn(t.error) ? "not_installed" : "failed" };
    const row = Array.isArray(t.data) ? t.data[0] : t.data;
    const total = isObj(row) ? Number(row.candidates) : NaN;
    const totalBytes = isObj(row) ? Number(row.bytes) : NaN;
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(totalBytes) || totalBytes < 0) return { ok: false, code: "failed" };
    const rec = await rpc(client, CLEANUP_RPC.record, { p_mode: mode, p_candidates: total, p_deleted: 0, p_failed: 0, p_bytes: totalBytes });
    return { ok: true, mode, candidates: total, deleted: 0, failed: 0, skipped: 0, bytes: totalBytes, stopped: null, recorded: !rec.error && rec.data === true };
  }

  // 지우기 모드: 오늘(UTC) 예약 수를 빼고 남은 몫만 후보로(참고값, 실제 상한은 DB 다시 확인이 지킴). 읽지 못하면 지우지 않는다.
  const today = await rpc(client, CLEANUP_RPC.usedToday, {});
  if (today.error) return { ok: false, code: missingFn(today.error) ? "not_installed" : "failed" };
  const done = today.data;
  if (typeof done !== "number" || !Number.isSafeInteger(done) || done < 0) return { ok: false, code: "failed" };
  const quota = Math.max(0, HUB_IMAGE_CLEANUP.dailyMax - done);
  if (quota === 0) {
    const rec = await rpc(client, CLEANUP_RPC.record, { p_mode: mode, p_candidates: 0, p_deleted: 0, p_failed: 0, p_bytes: 0 });
    return { ok: true, mode, candidates: 0, deleted: 0, failed: 0, skipped: 0, bytes: 0, stopped: "daily_cap", recorded: !rec.error && rec.data === true };
  }

  // 시간 예산: 원문 판 정리와 후보 묻기도 마감 전에만 시작한다(묶음 반복과 같은 판정). 마감이면 후보 0으로 아래 기록 경로를 탄다.
  const timeUp = () => deps.now() >= opts.deadlineAt;
  const size = new Map<string, number>();
  let stopped: "time" | "daily_cap" | null = null;
  if (timeUp()) stopped = "time";
  else {
    await rpc(client, CLEANUP_RPC.pruneVersions, { p_limit: 500 });
    if (timeUp()) stopped = "time";
    else {
      const c = await rpc(client, CLEANUP_RPC.candidates, { p_min_age_seconds: HUB_IMAGE_CLEANUP.minAgeSeconds, p_limit: quota });
      if (c.error) return { ok: false, code: missingFn(c.error) ? "not_installed" : "failed" };
      const rows = Array.isArray(c.data) ? c.data : [];
      for (const r of rows) {
        if (!isObj(r) || !isHubImagePath(r.name)) continue;
        const b = Number(r.bytes);
        size.set(r.name, Number.isSafeInteger(b) && b > 0 ? b : 0);
        if (size.size >= quota) break;
      }
    }
  }
  const names = [...size.keys()];
  let deleted = 0;
  let failed = 0;
  let skipped = 0;
  let bytes = 0;

  {
    for (let i = 0; i < names.length; i += HUB_IMAGE_CLEANUP.batch) {
      if (timeUp()) {
        stopped = "time";
        break;
      }
      const chunk = names.slice(i, i + HUB_IMAGE_CLEANUP.batch);
      const s = await rpc(client, CLEANUP_RPC.stillUnused, { p_paths: chunk });
      if (s.error || !Array.isArray(s.data)) {
        // 다시 확인을 못 하면 지우지 않는다(안전 쪽).
        skipped += chunk.length;
        continue;
      }
      const ok = new Set(s.data.filter((x): x is string => typeof x === "string"));
      const keep = chunk.filter((p) => ok.has(p));
      skipped += chunk.length - keep.length;
      // 다시 확인이 덜 돌려주면 하루 몫이 바닥났을 수 있다(다른 실행이 먼저 예약). 바닥났거나 확인 못 하면 이 묶음 뒤 멈춘다.
      let capped = false;
      if (keep.length < chunk.length) {
        const u = await rpc(client, CLEANUP_RPC.usedToday, {});
        capped = Boolean(u.error) || typeof u.data !== "number" || u.data >= HUB_IMAGE_CLEANUP.dailyMax;
      }
      if (keep.length === 0) {
        if (capped) {
          stopped = "daily_cap";
          break;
        }
        continue;
      }
      let removed: string[] | null = null;
      try {
        removed = await deps.remove(keep);
      } catch {
        removed = null;
      }
      if (!removed) {
        failed += keep.length;
        if (capped) {
          stopped = "daily_cap";
          break;
        }
        continue;
      }
      // 응답 이름이 전체 경로(hub/…)이거나 버킷 안 이름(…)일 수 있다. 맞춰지지 않으면 실패로 센다(다음 날 다시 후보, 이미 지워졌으면 후보에 안 나옴).
      const got = new Set(removed);
      for (const p of keep) {
        if (got.has(p) || got.has(p.slice(4))) {
          deleted += 1;
          bytes += size.get(p) ?? 0;
        } else failed += 1;
      }
      if (capped) {
        stopped = "daily_cap";
        break;
      }
    }
  }

  const rec = await rpc(client, CLEANUP_RPC.record, {
    p_mode: mode,
    p_candidates: names.length,
    p_deleted: deleted,
    p_failed: failed,
    p_bytes: bytes,
  });
  return { ok: true, mode, candidates: names.length, deleted, failed, skipped, bytes, stopped, recorded: !rec.error && rec.data === true };
}

// ---------------------------------------------------------------- 관리자 설정(보기·바꾸기)
export type CleanupSettings = { mode: CleanupMode; version: number; updatedAt: string | null; lastRun: { at: string; mode: string; candidates: number; deleted: number; failed: number; bytes: number } | null };
export type CleanupOutcome<T> = { ok: true; data: T } | { ok: false; code: "NOT_CONFIGURED" | "DENIED" | "INVALID_INPUT" | "CONFLICT" | "NOT_FOUND" | "FAILED"; message: string };
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const MSG = { denied: "관리자만 할 수 있습니다.", failed: "사진 정리 설정을 처리하지 못했습니다.", notConfigured: "서버 설정이 아직 없습니다." } as const;
const DB_CODES = new Set(["INVALID_INPUT", "CONFLICT", "NOT_FOUND"]);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function parseSettings(d: Record<string, unknown>): CleanupSettings | null {
  if (!(CLEANUP_MODES as readonly unknown[]).includes(d.mode)) return null;
  const last = isObj(d.last_run) ? d.last_run : null;
  return {
    mode: d.mode as CleanupMode,
    version: typeof d.version === "number" ? d.version : 0,
    updatedAt: typeof d.updated_at === "string" ? d.updated_at : null,
    lastRun: last
      ? { at: typeof last.at === "string" ? last.at : "", mode: typeof last.mode === "string" ? last.mode : "", candidates: num(last.candidates), deleted: num(last.deleted), failed: num(last.failed), bytes: num(last.bytes) }
      : null,
  };
}

async function adminCall<T>(deps: Pick<CleanupDeps, "getClient">, fn: string, args: Record<string, unknown>, pick: (d: Record<string, unknown>) => T | null): Promise<CleanupOutcome<T>> {
  const client = deps.getClient();
  if (!client) return { ok: false, code: "NOT_CONFIGURED", message: MSG.notConfigured };
  const r = await rpc(client, fn, args);
  // 관리자가 아니면 DB가 예외(distribution_assert_admin_actor) → 거절로 본다.
  if (r.error) return errCode(r.error) === "42501" ? { ok: false, code: "DENIED", message: MSG.denied } : { ok: false, code: "FAILED", message: MSG.failed };
  const d = isObj(r.data) ? r.data : null;
  if (!d) return { ok: false, code: "FAILED", message: MSG.failed };
  if (d.ok === false) {
    const code = typeof d.code === "string" && DB_CODES.has(d.code) ? (d.code as "INVALID_INPUT" | "CONFLICT" | "NOT_FOUND") : "FAILED";
    return { ok: false, code, message: typeof d.message === "string" && d.message ? d.message : MSG.failed };
  }
  const picked = d.ok === true ? pick(d) : null;
  return picked === null ? { ok: false, code: "FAILED", message: MSG.failed } : { ok: true, data: picked };
}

export async function getHubImageCleanup(deps: Pick<CleanupDeps, "getClient">, input: { actorId: string }): Promise<CleanupOutcome<CleanupSettings>> {
  if (!isUuid(input.actorId)) return { ok: false, code: "DENIED", message: MSG.denied };
  return adminCall(deps, CLEANUP_RPC.get, { p_actor_id: input.actorId }, parseSettings);
}

/** 모드 바꾸기는 관리자 설정으로만(기본값은 count, 이 함수 말고 바꾸는 길 없음). */
export async function setHubImageCleanupMode(
  deps: Pick<CleanupDeps, "getClient">,
  input: { actorId: string; mode: unknown; expectedVersion: unknown },
): Promise<CleanupOutcome<{ mode: CleanupMode; version: number }>> {
  if (!isUuid(input.actorId)) return { ok: false, code: "DENIED", message: MSG.denied };
  if (!(CLEANUP_MODES as readonly unknown[]).includes(input.mode)) return { ok: false, code: "INVALID_INPUT", message: "정리 방식은 끔·세기만·지우기 중 하나입니다." };
  if (!Number.isSafeInteger(input.expectedVersion) || (input.expectedVersion as number) < 1) return { ok: false, code: "INVALID_INPUT", message: "판 번호가 올바르지 않습니다." };
  return adminCall(deps, CLEANUP_RPC.set, { p_actor_id: input.actorId, p_mode: input.mode, p_expected_version: input.expectedVersion }, (d) =>
    (CLEANUP_MODES as readonly unknown[]).includes(d.mode) && typeof d.version === "number" ? { mode: d.mode as CleanupMode, version: d.version } : null,
  );
}
