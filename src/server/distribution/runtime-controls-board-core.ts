/**
 * 게시 스위치 화면용 상태(읽기 전용) — 의존성 주입 순수 함수. 계약: BE-PUBLISH-SWITCH-BOARD-CONTRACT-20261204-CC-BACKEND-01.md.
 * 쓰기 동작 0. 환경 값은 켜짐 여부(참·거짓)만 받는다(값·키·비밀값은 들어오지도 나가지도 않음).
 * 확인할 수 없는 것은 null(확인 불가)로 두고 열림으로 단정하지 않는다.
 */
import type { ActorResult } from "./actor-core";
import type { ReadOutcome } from "./read";
import { RUNTIME_CONTROL_SCOPES, type LiveControl, type RuntimeControlScope } from "./runtime-controls";
import type { WriteOutcome } from "./write-runner";

export const HELD_COUNT_LIMIT = 100;

export type ScopeRow = { scope: RuntimeControlScope; dbOn: boolean; version: number; reason: string; updatedAt: string } | null;
export type HeldCount = { count: number; more: boolean } | null;
export type ThreadsOff = "app_switch" | "global_switch" | "threads_switch" | "storage";

export type PublishSwitchBoard =
  | {
      status: "ok";
      rows: Record<RuntimeControlScope, ScopeRow>;
      threads: { open: boolean | null; off: ThreadsOff[]; heldJobs: HeldCount };
      instagram: { open: false; liveBuilt: false; heldJobs: HeldCount };
      blog: { manualOnly: true };
    }
  | { status: "denied" | "error" };

export type BoardDeps = {
  resolveActor: () => Promise<ActorResult>;
  readControls: () => Promise<WriteOutcome<LiveControl[]>>;
  threadsAppSwitchOn: () => boolean;
  storageReady: () => boolean;
  /** 해당 채널의 scheduled + hold_reason='live_gate_closed' 작업 id를 최대 limit건 읽는다. */
  readHeldIds: (channel: "threads" | "instagram", limit: number) => Promise<ReadOutcome<string[]>>;
};

async function heldOf(deps: BoardDeps, channel: "threads" | "instagram"): Promise<HeldCount> {
  try {
    const r = await deps.readHeldIds(channel, HELD_COUNT_LIMIT + 1);
    if (r.status !== "ok") return null;
    return { count: Math.min(r.data.length, HELD_COUNT_LIMIT), more: r.data.length > HELD_COUNT_LIMIT };
  } catch {
    return null;
  }
}

export async function getPublishSwitchBoard(deps: BoardDeps): Promise<PublishSwitchBoard> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  let controls: WriteOutcome<LiveControl[]>;
  try {
    controls = await deps.readControls();
  } catch {
    return { status: "error" };
  }
  if (controls.status === "denied") return { status: "denied" };
  if (controls.status !== "ok") return { status: "error" };

  const rows = {} as Record<RuntimeControlScope, ScopeRow>;
  for (const scope of RUNTIME_CONTROL_SCOPES) {
    const c = controls.data.find((x) => x.scope === scope);
    rows[scope] = c ? { scope, dbOn: c.liveEnabled === true, version: c.version, reason: c.reason, updatedAt: c.updatedAt } : null;
  }

  const off: ThreadsOff[] = [];
  if (!deps.threadsAppSwitchOn()) off.push("app_switch");
  if (rows.global && !rows.global.dbOn) off.push("global_switch");
  if (rows.threads && !rows.threads.dbOn) off.push("threads_switch");
  if (!deps.storageReady()) off.push("storage");
  // 전역·threads 행이 없으면 확인 불가(열림으로도 닫힘으로도 단정하지 않음). 다만 다른 이유로 이미 닫힌 것은 닫힘.
  const open = off.length > 0 ? false : rows.global && rows.threads ? true : null;

  const [threadsHeld, instagramHeld] = await Promise.all([heldOf(deps, "threads"), heldOf(deps, "instagram")]);
  return {
    status: "ok",
    rows,
    threads: { open, off, heldJobs: threadsHeld },
    instagram: { open: false, liveBuilt: false, heldJobs: instagramHeld },
    blog: { manualOnly: true },
  };
}
