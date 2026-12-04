import "server-only";
import { readKitKey } from "@/server/kit-instagram/lib/operatorKeys";
import { createHash, randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteDispatchJob, setDispatchJobEnabled, upsertDispatchJob } from "./cronJobOrg";
import { MEMBER_DISPATCH_PATH, PLATFORM_SCHEDULER_ENV, SCHEDULER_IS_STANDALONE, SCHEDULER_SITE_ORIGIN, SCHEDULER_TABLE, SCHEDULER_TOKEN_PREFIX, countRemainingWork } from "./schedulerConfig";

// 회원별 예약 실행 방식 — 회원이 실행 방식을 고른다(2026-10-19 주인님 지시). 지침: 루트 docs/SCHEDULER_POLICY.md
// 공용 기준 코드 「member-scheduler」(2026-10-20 15개로 확대, 구 insta-member-scheduler): 기준 = cardnews-studio/src/lib/instagram/memberScheduler.ts,
// 사본 = 인스타 3개 + threads-content-ops·threads·insta_auto_poster·threads-affiliate-poster(예약형) + booking-reminder·crm-google-form·kakao_auto_poster·
// naver-cafe-poster·stepmail·trending-product-finder·youtube-auto-reply(정기형). 기준만 고치고 `node scripts/check-shared-modules.mjs --sync`.
// 프로그램마다 다른 값(사이트 주소·표·토큰 앞글자·환경변수·설치 키트 여부·「남은 일」 세기·실행 주소)은 같은 폴더 `schedulerConfig.ts`.
// · ① vercel(운영 기본): 사이트의 Vercel 예약 호출(vercel.json)이 처리. 회원은 키 없이 예약(또는 규칙 켜기)만 하면 된다.
// · ② cronjob: 회원 본인 cron-job.org API 키 → 남은 일이 생기면 회원 cron-job.org 작업을 자동 생성·켜기(회원 전용 토큰, DB엔 해시),
//   남은 일이 0이면 자동 끄기.
// · 일시정지는 두 방식 모두: 운영자 호출은 일시정지 회원을 건너뛰고, cronjob 회원은 작업도 끈다.
// · Vercel 방식 사용 가능 여부: 이식(2026-12-04, Backend msg_56a1d7016d46)으로 설치 키트처럼 기본 꺼짐 — PLATFORM_SCHEDULER_ENV=on일 때만 켜짐.
//   사이트 vercel.json에 매분 예약 호출(Pro)이 들어가기 전에는 켜져 보이면 조용히 실패하므로, 환경 값이 없으면 cron-job.org 방식이 기본.

/** 회원 cron-job.org가 부를 이 사이트 주소(공식 주소 = programs.app_url) */
const SITE_ORIGIN = SCHEDULER_SITE_ORIGIN;

export { SCHEDULER_TABLE };
export const CRONJOB_PROVIDER = "cronjob_org_api_key";

export type SchedulerMode = "vercel" | "cronjob";
/** 기본 실행 방식: AIMaster 운영은 Vercel, 설치 키트(배포판)는 cron-job.org(주인님 지시 2026-10-19 — 수강생은 대부분 Vercel 무료로 시작) */
export const DEFAULT_SCHEDULER_MODE: SchedulerMode = !SCHEDULER_IS_STANDALONE && process.env[PLATFORM_SCHEDULER_ENV]?.trim().toLowerCase() === "on" ? "vercel" : "cronjob";
type SchedulerRow = { user_id: string; mode: SchedulerMode; active: boolean; paused: boolean };

/** 사이트의 Vercel 예약 호출로 회원 예약을 처리할 수 있는가 */
export function platformSchedulerEnabled(): boolean {
  const flag = process.env[PLATFORM_SCHEDULER_ENV]?.trim().toLowerCase();
  return flag === "on";
}

/**
 * 회원 전용 실행 주소. 이식(2026-12-04, Backend msg_40c48ca9c609): 사이트는 cron-job.org 키 하나를 관리자들이 함께 쓰므로
 * 주소가 같으면 작업을 주소로 찾을 때 서로의 작업(토큰)을 덮어쓰고 끈다. 회원마다 ?schedule=<sha256(회원 id) 앞 24자>를 붙여 작업을 나눈다
 * (실행 경로는 이 값을 읽지 않고 Authorization 토큰으로만 회원을 판단한다 — 쓰레드 이식본과 같은 방식).
 */
export function memberDispatchUrl(userId: string): string {
  if (!SITE_ORIGIN) throw new Error("사이트 주소를 확인하지 못했습니다.");
  if (!userId) throw new Error("회원을 확인하지 못했습니다.");
  const schedule = createHash("sha256").update(userId).digest("hex").slice(0, 24);
  return `${SITE_ORIGIN}${MEMBER_DISPATCH_PATH}?schedule=${schedule}`;
}

export function hashMemberToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newMemberToken(): { token: string; hash: string } {
  const token = `${SCHEDULER_TOKEN_PREFIX}_${randomBytes(32).toString("hex")}`;
  return { token, hash: hashMemberToken(token) };
}

const now = () => new Date().toISOString();

// 이식: cron-job.org 키는 사이트 키 저장소(cronjob_org_api_key)에서 읽는다(service·userId 인자는 원본 모양 유지용).
export async function memberCronjobKey(_service: SupabaseClient, _userId: string): Promise<string | null> {
  return readKitKey("cronjob_org_api_key");
}

async function schedulerRow(service: SupabaseClient, userId: string): Promise<SchedulerRow | null> {
  const { data } = await service.from(SCHEDULER_TABLE).select("user_id, mode, active, paused").eq("user_id", userId).maybeSingle();
  return (data as SchedulerRow | null) ?? null;
}

/** 회원이 고른 실행 방식(행이 없으면 기본값 vercel) */
export async function memberSchedulerMode(service: SupabaseClient, userId: string): Promise<SchedulerMode> {
  return (await schedulerRow(service, userId))?.mode ?? DEFAULT_SCHEDULER_MODE;
}

/** 이 회원의 남은 일(예약형: 남은 예약 글 / 정기형: 켜진 규칙 등) — 0이면 회원 cron-job.org 작업을 끈다. 세는 방법은 schedulerConfig.ts */
export async function remainingScheduled(service: SupabaseClient, userId: string): Promise<number> {
  return countRemainingWork(service, userId);
}

/** 행이 없으면 자리표시 해시로 만든다(형식이 달라 실행 주소 토큰으로는 절대 맞지 않음). cronjob 첫 연결 때 진짜 토큰으로 바뀐다. */
async function ensureRow(service: SupabaseClient, userId: string): Promise<void> {
  if (await schedulerRow(service, userId)) return;
  await service.from(SCHEDULER_TABLE).insert({ user_id: userId, token_hash: `unset-${userId}`, mode: DEFAULT_SCHEDULER_MODE, active: false, paused: false });
}

/** 운영자(Vercel) 실행에서 제외할 회원: cron-job.org를 고른 회원(본인 호출이 처리) + 일시정지한 회원 */
export async function membersExcludedFromPlatform(service: SupabaseClient): Promise<string[]> {
  const { data, error } = await service.from(SCHEDULER_TABLE).select("user_id").or("mode.eq.cronjob,paused.eq.true");
  if (error) throw new Error("예약 실행 방식 목록을 읽지 못했습니다.");
  return (data ?? []).map((row) => row.user_id as string);
}

export async function memberIdForToken(service: SupabaseClient, token: string): Promise<string | null> {
  if (!new RegExp(`^${SCHEDULER_TOKEN_PREFIX}_[0-9a-f]{64}$`).test(token)) return null;
  const { data } = await service.from(SCHEDULER_TABLE).select("user_id, mode").eq("token_hash", hashMemberToken(token)).maybeSingle();
  if (!data) return null;
  if (data.mode !== "cronjob") {
    // 2026-10-20: 방식이 바뀐 뒤에도 cron-job.org 작업이 켜진 채 남은 경우(재개·방식 변경이 겹침) — 실행은 하지 않고(401) 작업을 꺼서 헛호출을 멈춘다.
    const key = await memberCronjobKey(service, data.user_id as string);
    if (key) await setDispatchJobEnabled(key, memberDispatchUrl(data.user_id as string), false).catch(() => undefined);
    await service.from(SCHEDULER_TABLE).update({ active: false, updated_at: now() }).eq("user_id", data.user_id);
    return null;
  }
  return data.user_id as string;
}

/**
 * cronjob 회원의 예약 직후 호출: 회원 cron-job.org 작업이 실제로 켜져 있게 만든다(예약 1건당 cron-job.org 호출 1~2회).
 * DB에 켜짐으로 적혀 있어도 cron-job.org가 실패 25회 뒤 작업을 자동으로 껐을 수 있어 매번 실제 상태를 확인한다. 일시정지 중이면 켜지 않는다.
 */
export async function ensureMemberSchedulerRunning(service: SupabaseClient, userId: string, apiKey: string): Promise<{ paused: boolean }> {
  const row = await schedulerRow(service, userId);
  if (row?.paused) return { paused: true };
  const url = memberDispatchUrl(userId);
  if (row && (await memberIdTokenReady(service, userId)) && (await setDispatchJobEnabled(apiKey, url, true))) {
    await service.from(SCHEDULER_TABLE).update({ active: true, updated_at: now() }).eq("user_id", userId);
    return { paused: false };
  }
  // 처음 연결이거나 회원이 cron-job.org에서 작업을 지운 경우: 새 토큰으로 작업을 만든다. 토큰을 먼저 저장해야 첫 호출이 401이 되지 않는다.
  const { token, hash } = newMemberToken();
  const { error } = await service.from(SCHEDULER_TABLE).upsert({ user_id: userId, token_hash: hash, mode: "cronjob", active: false, paused: false, updated_at: now() }, { onConflict: "user_id" });
  if (error) throw new Error("예약 실행 연결 정보를 저장하지 못했습니다.");
  const jobId = await upsertDispatchJob(apiKey, url, token);
  await service.from(SCHEDULER_TABLE).update({ cronjob_job_id: jobId, active: true, updated_at: now() }).eq("user_id", userId);
  return { paused: false };
}

/** 진짜 토큰(자리표시가 아닌 해시)이 저장돼 있는가 — 없으면 작업이 있어도 401이므로 새로 만든다 */
async function memberIdTokenReady(service: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await service.from(SCHEDULER_TABLE).select("token_hash").eq("user_id", userId).maybeSingle();
  return Boolean(data?.token_hash && /^[0-9a-f]{64}$/.test(data.token_hash as string));
}

/** cronjob 회원 전용 실행이 끝날 때: 남은 예약이 없으면 작업을 끈다. 끄는 사이 새 예약이 들어왔으면 다시 켠다. */
export async function stopMemberSchedulerIfIdle(service: SupabaseClient, userId: string): Promise<boolean> {
  if ((await remainingScheduled(service, userId)) > 0) return false;
  const key = await memberCronjobKey(service, userId);
  if (!key) return false;
  const url = memberDispatchUrl(userId);
  await setDispatchJobEnabled(key, url, false);
  await service.from(SCHEDULER_TABLE).update({ active: false, updated_at: now() }).eq("user_id", userId);
  if ((await remainingScheduled(service, userId)) > 0) {
    await setDispatchJobEnabled(key, url, true);
    await service.from(SCHEDULER_TABLE).update({ active: true, updated_at: now() }).eq("user_id", userId);
    return false;
  }
  return true;
}

/** 실행 방식 바꾸기. cronjob으로 바꾸면 키가 있어야 하고 남은 예약이 있으면 작업을 켠다. vercel로 바꾸면 회원 작업을 끈다. */
export async function setMemberSchedulerMode(service: SupabaseClient, userId: string, mode: SchedulerMode): Promise<void> {
  await ensureRow(service, userId);
  const key = await memberCronjobKey(service, userId);
  if (mode === "cronjob") {
    if (!key) throw new Error("cron-job.org로 실행하려면 아래 칸에 본인 cron-job.org API 키를 먼저 저장해 주세요.");
    const previousMode = await memberSchedulerMode(service, userId);
    await service.from(SCHEDULER_TABLE).update({ mode: "cronjob", updated_at: now() }).eq("user_id", userId);
    if ((await remainingScheduled(service, userId)) > 0) {
      try {
        await ensureMemberSchedulerRunning(service, userId, key);
      } catch (error) {
        // 2026-10-20: cron-job.org 작업을 켜지 못하면 이전 방식으로 되돌린다 — cronjob으로 남으면 운영자 실행에서도 빠져 예약이 멈춘다.
        await service.from(SCHEDULER_TABLE).update({ mode: previousMode, active: false, updated_at: now() }).eq("user_id", userId);
        throw error;
      }
    }
    return;
  }
  if (!platformSchedulerEnabled()) throw new Error(SCHEDULER_IS_STANDALONE
    ? "이 사이트는 Vercel 예약 호출이 꺼져 있어 cron-job.org 방식만 쓸 수 있습니다(설치 키트: Vercel 유료(Pro)라면 KIT/enable-vercel-cron 실행)."
    : "이 사이트는 Vercel 예약 호출이 꺼져 있어 「내 cron-job.org」 방식만 쓸 수 있습니다.");
  if (key) { try { await setDispatchJobEnabled(key, memberDispatchUrl(userId), false); } catch { /* 키가 무효여도 방식 변경은 진행 */ } }
  await service.from(SCHEDULER_TABLE).update({ mode: "vercel", active: false, updated_at: now() }).eq("user_id", userId);
}

export async function pauseMemberScheduler(service: SupabaseClient, userId: string): Promise<{ jobStopped: boolean }> {
  await ensureRow(service, userId);
  // 2026-10-20: 일시정지를 먼저 저장한다 — cron-job.org 끄기가 실패해도(하루 한도 등) 회원 실행 주소가 일시정지 회원을 건너뛰므로(skipPausedMember) 발송되지 않는다.
  await service.from(SCHEDULER_TABLE).update({ active: false, paused: true, updated_at: now() }).eq("user_id", userId);
  const key = await memberCronjobKey(service, userId);
  if (!key || (await memberSchedulerMode(service, userId)) !== "cronjob") return { jobStopped: true };
  try {
    await setDispatchJobEnabled(key, memberDispatchUrl(userId), false);
    return { jobStopped: true };
  } catch (error) {
    console.error("[pauseMemberScheduler] cron-job.org 작업 끄기 실패 — 다음 회원 실행 때 다시 시도", error instanceof Error ? error.message : error);
    return { jobStopped: false };
  }
}

/** 회원 실행 주소용: 일시정지된 회원이면 true(실행하지 않음). 일시정지 때 작업 끄기에 실패했을 수 있으니 여기서 다시 끈다. 방식이 「내 cron-job.org」가 아닌 회원은 memberIdForToken이 먼저 거른다. */
export async function skipPausedMember(service: SupabaseClient, userId: string): Promise<boolean> {
  if (!(await schedulerRow(service, userId))?.paused) return false;
  const key = await memberCronjobKey(service, userId);
  if (key) await setDispatchJobEnabled(key, memberDispatchUrl(userId), false).catch(() => undefined);
  return true;
}

export async function resumeMemberScheduler(service: SupabaseClient, userId: string): Promise<{ started: boolean }> {
  await service.from(SCHEDULER_TABLE).update({ paused: false, updated_at: now() }).eq("user_id", userId);
  if ((await memberSchedulerMode(service, userId)) === "vercel") return { started: platformSchedulerEnabled() };
  const key = await memberCronjobKey(service, userId);
  if (!key || (await remainingScheduled(service, userId)) === 0) return { started: false };
  try {
    await ensureMemberSchedulerRunning(service, userId, key);
  } catch (error) {
    // 2026-10-20: 작업을 켜지 못하면 일시정지 상태로 되돌린다 — 화면(일시정지됨)과 DB가 어긋나지 않게.
    await service.from(SCHEDULER_TABLE).update({ paused: true, active: false, updated_at: now() }).eq("user_id", userId);
    throw error;
  }
  return { started: true };
}

/**
 * cron-job.org 키를 지우거나 바꿀 때: 회원 작업을 지우고 토큰을 무효로 한다. 지울 때는 cronjob 방식이던 회원을 기본(vercel)으로 되돌린다(바꿀 때는 keepMode)
 * (Vercel을 못 쓰는 사이트면 방식은 그대로 두고 키를 다시 등록해야 예약이 돈다). 일시정지 상태는 유지.
 */
export async function removeMemberScheduler(service: SupabaseClient, userId: string, options: { keepMode?: boolean } = {}): Promise<void> {
  const key = await memberCronjobKey(service, userId);
  if (key) {
    try { await deleteDispatchJob(key, memberDispatchUrl(userId)); } catch { /* 키가 이미 무효일 수 있음 — 연결 정보만 정리 */ }
  }
  const row = await schedulerRow(service, userId);
  if (!row) return;
  await service.from(SCHEDULER_TABLE).update({
    token_hash: `unset-${userId}`, cronjob_job_id: null, active: false,
    mode: !options.keepMode && platformSchedulerEnabled() ? "vercel" : row.mode, updated_at: now(),
  }).eq("user_id", userId);
}

export type MemberSchedulerState = {
  mode: SchedulerMode;
  defaultMode: SchedulerMode;
  platformAvailable: boolean;
  hasKey: boolean;
  state: "platform" | "platform-off" | "no-key" | "paused" | "running" | "idle";
  scheduled: number;
};

/** 화면 표시용(cron-job.org를 부르지 않고 DB만 본다) */
export async function memberSchedulerState(service: SupabaseClient, userId: string): Promise<MemberSchedulerState> {
  const [key, row, scheduled] = await Promise.all([memberCronjobKey(service, userId), schedulerRow(service, userId), remainingScheduled(service, userId)]);
  const mode: SchedulerMode = row?.mode ?? DEFAULT_SCHEDULER_MODE;
  const platformAvailable = platformSchedulerEnabled();
  const base = { mode, defaultMode: DEFAULT_SCHEDULER_MODE, platformAvailable, hasKey: Boolean(key), scheduled };
  if (row?.paused) return { ...base, state: "paused" };
  if (mode === "vercel") return { ...base, state: platformAvailable ? "platform" : "platform-off" };
  if (!key) return { ...base, state: "no-key" };
  return { ...base, state: row?.active ? "running" : "idle" };
}
