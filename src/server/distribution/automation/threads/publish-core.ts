/**
 * 쓰레드 자동화 T2 '지금 발행' — 의존성 주입 순수 함수(시험 대상). 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 6절.
 *
 * 새 게시 경로·새 스위치를 만들지 않는다:
 *   - 작업 생성은 DB distribution_create_job(mode='live'). 승인·최신성·gate·멱등(열린 작업 유일)은 DB가 최종 판단.
 *   - 게시는 게시 기반의 runThreadsLiveOnce(컨테이너, 최종 재검사 뒤 1회 게시, 애매하면 다시 보내지 않음, 결과 기록).
 *   - 잠금은 DB 스위치(전역, threads)와 앱 환경 스위치(DISTRIBUTION_THREADS_LIVE_ENABLED === "1"). 셋 다 열려야 게시.
 * 꺼져 있으면 작업을 만들지 않고 Threads 호출 0(publish_off). 본문·토큰·주소는 결과에 싣지 않는다.
 */
import type { ActorResult } from "../../actor-core";
import type { ContentDetailDto } from "../../dto";
import type { JobDto } from "../../jobs-dto";
import type { ThreadsLiveResult } from "../../live/threads-worker";
import type { ReadOutcome } from "../../read";
import type { LiveControl } from "../../runtime-controls";
import { validateThreadsText } from "../../threads/client";
import { isUuid } from "../../validation";
import { runDistributionWrite, type RpcClient, type WriteOutcome } from "../../write-runner";

export const PUBLISH_NOTICES = [
  "publish_done",
  "publish_failed",
  "publish_unknown",
  "publish_queued",
  "publish_cancelled",
  "publish_off",
  "publish_already_queued",
  "publish_not_approved",
  "publish_text_invalid",
  "publish_invalid",
  "publish_denied",
  "publish_error",
] as const;
export type PublishNotice = (typeof PUBLISH_NOTICES)[number];

export type PublishOff = "app_switch" | "global_switch" | "threads_switch" | "storage";

/** 같은 콘텐츠에 이미 있는 실게시 작업 때문에 발행을 막는 이유. null이면 막지 않음. */
export type PublishBlock = "off" | "held" | "in_progress" | "unknown" | "failed" | "published" | null;

export type LatestLiveJob = {
  jobId: string;
  status: string;
  holdReason: string | null;
  externalUrl: string | null;
  lastErrorCode: string | null;
} | null;

export type ThreadsPublishState =
  | { status: "ok"; enabled: boolean; off: PublishOff[]; latestJob: LatestLiveJob; block: PublishBlock; canPublish: boolean }
  | { status: "denied" | "error" };

export type PublishDeps = {
  resolveActor: () => Promise<ActorResult>;
  /** service RPC(작업 생성). */
  getClient: () => RpcClient | null;
  appSwitchOn: () => boolean;
  /** 연결 저장소 준비(키링과 service 연결). */
  storageReady: () => boolean;
  readControls: () => Promise<WriteOutcome<LiveControl[]>>;
  readContent: (contentId: string) => Promise<ReadOutcome<ContentDetailDto | null>>;
  listJobs: (contentId: string) => Promise<ReadOutcome<JobDto[]>>;
  /** 실행기 1회(앱 스위치는 service가 넣는다). */
  runWorker: () => Promise<ThreadsLiveResult>;
};

export const PUBLISH_MAX_ATTEMPTS = 1;

export const PUBLISH_FALLBACK_PAGE = "/admin/automation/threads";

/**
 * 결과를 돌려보낼 화면. contentId가 uuid면 그 원고의 쓰레드 초안 화면(발행 칸이 있는 곳), 아니면 쓰레드 자동화 화면.
 * 주소에는 허용 목록 notice와 uuid 작업 id만 싣는다(본문·토큰·게시 주소 없음).
 */
export function publishReturnUrl(contentId: unknown, notice: PublishNotice, jobId: string | null): string {
  const page = isUuid(contentId) ? `/admin/distribution/contents/${contentId}/channels/threads` : PUBLISH_FALLBACK_PAGE;
  const safeNotice = (PUBLISH_NOTICES as readonly string[]).includes(notice) ? notice : "publish_error";
  return `${page}?notice=${safeNotice}${jobId && isUuid(jobId) ? `&job=${jobId}` : ""}`;
}

async function offReasons(deps: PublishDeps): Promise<PublishOff[] | "denied" | "error"> {
  const off: PublishOff[] = [];
  if (!deps.appSwitchOn()) off.push("app_switch");
  let controls: WriteOutcome<LiveControl[]>;
  try {
    controls = await deps.readControls();
  } catch {
    return "error";
  }
  if (controls.status === "denied") return "denied";
  if (controls.status !== "ok") return "error";
  const on = (scope: string) => controls.status === "ok" && controls.data.some((c) => c.scope === scope && c.liveEnabled);
  if (!on("global")) off.push("global_switch");
  if (!on("threads")) off.push("threads_switch");
  if (!deps.storageReady()) off.push("storage");
  return off;
}

function latestThreadsLive(jobs: JobDto[]): LatestLiveJob {
  const mine = jobs.filter((j) => j.channel === "threads" && j.mode === "live");
  mine.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const j = mine[0];
  return j ? { jobId: j.id, status: j.rawStatus, holdReason: j.holdReason, externalUrl: j.externalUrl, lastErrorCode: j.lastErrorCode } : null;
}

export function blockOf(enabled: boolean, job: LatestLiveJob): PublishBlock {
  if (!enabled) return "off";
  if (!job) return null;
  if (job.status === "scheduled" && job.holdReason !== null) return "held";
  if (job.status === "scheduled" || job.status === "dispatching") return "in_progress";
  if (job.status === "unknown") return "unknown";
  if (job.status === "failed") return "failed";
  if (job.status === "published") return "published";
  return null; // cancelled, abandoned 등은 새로 발행 가능
}

/** 화면용 상태. contentId가 있으면 그 콘텐츠의 최근 Threads 실게시 작업으로 재발행을 막는다(publish_unknown 뒤 포함). */
export async function getThreadsPublishState(deps: PublishDeps, contentId?: unknown): Promise<ThreadsPublishState> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  const off = await offReasons(deps);
  if (off === "denied") return { status: "denied" };
  if (off === "error") return { status: "error" };
  const enabled = off.length === 0;
  let latestJob: LatestLiveJob = null;
  if (contentId !== undefined && contentId !== null && contentId !== "") {
    if (!isUuid(contentId)) return { status: "error" };
    let jobs: ReadOutcome<JobDto[]>;
    try {
      jobs = await deps.listJobs(contentId);
    } catch {
      return { status: "error" };
    }
    if (jobs.status !== "ok") return { status: "error" };
    latestJob = latestThreadsLive(jobs.data);
  }
  const block = blockOf(enabled, latestJob);
  return { status: "ok", enabled, off, latestJob, block, canPublish: block === null };
}

function noticeOfCreateError(o: Exclude<WriteOutcome<string>, { status: "ok" }>): PublishNotice {
  if (o.status === "denied") return "publish_denied";
  if (o.status === "invalid") return "publish_invalid";
  if (o.status !== "db_error") return "publish_error";
  switch (o.error.code) {
    case "live_gate_closed":
      return "publish_off";
    case "duplicate":
    case "republish_confirmation":
      return "publish_already_queued";
    case "not_approved":
    case "stale_content":
    case "not_latest":
      return "publish_not_approved";
    default:
      return "publish_error";
  }
}

function noticeOfRun(r: ThreadsLiveResult, jobId: string): PublishNotice {
  if (!("jobId" in r) || r.jobId !== jobId) return "publish_queued";
  switch (r.status) {
    case "published":
      return "publish_done";
    case "failed":
      return "publish_failed";
    case "cancelled":
      return "publish_cancelled";
    default:
      return "publish_unknown"; // unknown, uncertain, interrupted, evidence_conflict — 완료로 단정하지 않는다
  }
}

/**
 * '지금 발행'. 입력: contentId, draftRevisionId, confirmPublish=on.
 * 순서: 관리자 → 게시 준비(닫혀 있으면 publish_off, 작업 0·호출 0) → 입력 → 현재 Threads 초안·500자 사전 검사 → 작업 생성 → 실행기 1회.
 */
export async function publishThreadsNow(deps: PublishDeps, form: { get(name: string): unknown }): Promise<{ notice: PublishNotice; jobId: string | null }> {
  const done = (notice: PublishNotice, jobId: string | null = null) => ({ notice, jobId });
  const actor = await deps.resolveActor();
  if (!actor.ok) return done("publish_denied");

  const off = await offReasons(deps);
  if (off === "denied") return done("publish_denied");
  if (off === "error") return done("publish_error");
  if (off.length > 0) return done("publish_off");

  const contentId = form.get("contentId");
  const draftRevisionId = form.get("draftRevisionId");
  if (!isUuid(contentId) || !isUuid(draftRevisionId) || form.get("confirmPublish") !== "on") return done("publish_invalid");

  let content: ReadOutcome<ContentDetailDto | null>;
  try {
    content = await deps.readContent(contentId);
  } catch {
    return done("publish_error");
  }
  if (content.status !== "ok") return done("publish_error");
  if (!content.data) return done("publish_invalid");
  const draft = content.data.drafts.threads;
  // Threads 초안의 현재 판만 발행한다(다른 채널 초안이나 옛 판 id는 받지 않음)
  if (!draft || draft.archived || !draft.revision || draft.revision.id !== draftRevisionId) return done("publish_not_approved");
  if (!validateThreadsText(draft.revision.body)) return done("publish_text_invalid");

  const created = await runDistributionWrite<{ draftRevisionId: string }, string>({
    resolveActor: deps.resolveActor,
    getClient: deps.getClient,
    validate: () => ({ ok: true, value: { draftRevisionId } }),
    fn: "distribution_create_job",
    params: (actorId, input) => ({
      p_actor_id: actorId,
      p_draft_revision_id: input.draftRevisionId,
      p_mode: "live",
      p_scheduled_at: null,
      p_schedule_tz: null,
      p_max_attempts: PUBLISH_MAX_ATTEMPTS,
      p_allow_republish: false,
    }),
    parse: (d) => (isUuid(d) ? d : null),
  });
  if (created.status !== "ok") return done(noticeOfCreateError(created));
  const jobId = created.data;

  let run: ThreadsLiveResult;
  try {
    run = await deps.runWorker();
  } catch {
    return done("publish_unknown", jobId); // 실행 중 예외: 게시 여부를 단정하지 않는다
  }
  return done(noticeOfRun(run, jobId), jobId);
}
