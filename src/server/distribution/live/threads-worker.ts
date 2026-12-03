/**
 * Threads 텍스트 live 게시 워커 1회 실행 — 의존성 주입(테스트 대상). LIVE-WORKER-029.
 *
 * 기본값은 닫힘(fail closed):
 *   - deps.liveEnabled가 true가 아니면 RPC·HTTP를 하나도 부르지 않는다(DB live gate와 별개인 앱 측 스위치).
 *   - HTTP(deps.http)·키링·service RPC 연결 중 하나라도 없으면 not_ready. 이 모듈은 기본 fetch를 쓰지 않는다
 *     (실제 Threads 호출 경로·스케줄러는 등록하지 않았다).
 *   - DB live gate(distribution_live_gate)가 false인 동안은 선점 단계에서 live_gate_closed hold가 걸려 실행되지 않는다.
 * 순서(상태 변경은 모두 기존/forward RPC로만):
 *   1) distribution_claim_threads_live_job — threads·live만 1건(근거·live gate·연결 검사, lease 재개 포함)
 *   2) distribution_live_execution_context — 실행 시점 재검사(취소·승인·최신성·gate·연결) + 본문·연결 식별자
 *   3) distribution_read_channel_credential(readCredentialForWorker) — 서버 안에서만 복호화, 계정 일치 확인
 *   4) advance container_requested(요청 전 기록) → 컨테이너 생성 → advance container_created(받은 ID를 먼저 커밋)
 *      — ID 기록이 확인되지 않으면 더 진행하지 않는다
 *   5) 상태 조회(횟수 제한) → processing(IN_PROGRESS)/ready(FINISHED). ERROR/EXPIRED·PUBLISHED·조회 실패는 시도 실패
 *   6) publish 직전 2)·3) 재검사(credential 재복호화) → distribution_request_live_publish: 한 트랜잭션에서 잠금 →
 *      최종 재검사 → publish_requested 기록(QA-120 F1). {authorized:true}일 때만 publish 1회. 오류·응답 유실·형식 불명이면
 *      보내지 않는다. 기준 시점은 그 트랜잭션 커밋이다(이후의 철회·취소는 이미 승인된 요청을 되돌리지 않는다).
 *   7) published → permalink(실패해도 게시 실패 아님) → complete_attempt(published, 외부 ID·URL·계정 = provider_response 증거)
 *      rejected → failed(publish 요청 후라 auto 금지) · unknown → complete_attempt(unknown). **애매한 publish는 다시 보내지 않는다.**
 *   8) 게시 결과 반영이 실패하면 late evidence로 남기고 uncertain(재게시 없음).
 * 토큰은 SecretToken으로만 다루고 RPC 인자·결과·요약에 싣지 않는다.
 */
import { randomBytes } from "node:crypto";
import type { KeyringResult } from "../connections/crypto";
import { readCredentialForWorker, type WorkerCredential } from "../connections/service";
import { mapDistributionDbError, unavailableError, type MappedDbError } from "../errors";
import { isUuid } from "../validation";
import type { RpcClient } from "../write-runner";
import { createTextContainer, getContainerStatus, getPermalink, publishContainer, validateThreadsText } from "../threads/client";
import type { ThreadsError, ThreadsHttpDeps } from "../threads/types";

export const LIVE_WORKER_RPC = Object.freeze({
  claim: "distribution_claim_threads_live_job",
  context: "distribution_live_execution_context",
  advance: "distribution_advance_phase",
  complete: "distribution_complete_attempt",
  lateEvidence: "distribution_record_late_evidence",
  /** 최종 재검사 + publish_requested 기록(한 트랜잭션, 20261118010000) */
  requestPublish: "distribution_request_live_publish",
} as const);

const DEFAULT_LEASE_SECONDS = 120;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_MAX_POLLS = 10;
export const PERMALINK_UNCONFIRMED_ISSUE = "permalink_unconfirmed";

export type ThreadsLiveWorkerDeps = {
  /** 앱 측 live 스위치. true일 때만 실행한다(기본 닫힘). */
  liveEnabled: boolean;
  getClient: () => RpcClient | null;
  getKeyring: () => KeyringResult;
  /** Threads HTTP. 실제 fetch 등록은 이 작업 범위 밖 — null이면 not_ready. */
  http: ThreadsHttpDeps | null;
  workerId?: () => string;
  leaseSeconds?: number;
  pollIntervalMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
};

export type LiveStage =
  | "context"
  | "credential"
  | "container_requested"
  | "container_create"
  | "container_created"
  | "container_status"
  | "pre_publish"
  | "publish_requested"
  | "publish"
  | "complete";

export type ThreadsLiveResult =
  | { status: "disabled" }
  | { status: "not_ready" }
  | { status: "idle" }
  | { status: "claim_error"; error: MappedDbError }
  | { status: "published"; jobId: string; postId: string; permalink: string | null; urlConfirmed: boolean }
  | { status: "evidence_conflict"; jobId: string; postId: string }
  | { status: "unknown"; jobId: string; code: string }
  | { status: "failed"; jobId: string; code: string; stage: LiveStage }
  | { status: "cancelled"; jobId: string; stage: LiveStage }
  /** 시도를 닫지 못함 — 작업은 dispatching으로 남고 lease 만료 뒤 기존 회수 규칙이 분류한다. */
  | { status: "interrupted"; jobId: string; stage: LiveStage; error: MappedDbError | null }
  /** 게시는 됐을 수 있거나 확인됐지만 결과 반영이 불명. 재게시하지 않는다. */
  | { status: "uncertain"; jobId: string; stage: LiveStage; postId: string | null; lateEvidence: "recorded" | "failed" | "not_attempted" };

type RetryPolicy = "auto" | "operator_only" | "never";
type Call = { ok: true; data: unknown } | { ok: false; error: MappedDbError; lost: boolean };

type Ctx = {
  body: unknown;
  connectionId: string;
  ownerId: string;
  externalAccountId: string;
  attemptNo: number;
  phaseReached: string;
  containerId: string | null;
  containerStatus: string | null;
};

const ID_RE = /^[0-9]{1,32}$/;
const PHASES = ["none", "container_requested", "container_created", "processing", "ready", "publish_requested", "confirming", "done"];

function obj(d: unknown): Record<string, unknown> | null {
  return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

function parseClaim(d: unknown): { claimed: false } | { claimed: true; jobId: string; attemptId: string; resumed: boolean } | null {
  const o = obj(d);
  if (!o) return null;
  if (o.claimed === false) return { claimed: false };
  if (o.claimed === true && isUuid(o.job_id) && isUuid(o.attempt_id) && typeof o.resumed === "boolean") {
    return { claimed: true, jobId: o.job_id, attemptId: o.attempt_id, resumed: o.resumed };
  }
  return null;
}

function parseCtx(d: unknown): { ok: true; ctx: Ctx } | { ok: false; problem: string } | null {
  const o = obj(d);
  if (!o) return null;
  if (o.ok === false && typeof o.problem === "string" && /^[a-z_]{1,40}$/.test(o.problem)) return { ok: false, problem: o.problem };
  if (
    o.ok === true &&
    isUuid(o.connection_id) &&
    isUuid(o.owner_id) &&
    typeof o.external_account_id === "string" &&
    Number.isInteger(o.attempt_no) &&
    typeof o.phase_reached === "string" &&
    PHASES.includes(o.phase_reached) &&
    (o.provider_container_id === null || (typeof o.provider_container_id === "string" && ID_RE.test(o.provider_container_id))) &&
    (o.container_status === null || typeof o.container_status === "string")
  ) {
    return {
      ok: true,
      ctx: {
        body: o.body,
        connectionId: o.connection_id,
        ownerId: o.owner_id,
        externalAccountId: o.external_account_id,
        attemptNo: o.attempt_no as number,
        phaseReached: o.phase_reached,
        containerId: (o.provider_container_id as string | null) ?? null,
        containerStatus: (o.container_status as string | null) ?? null,
      },
    };
  }
  return null;
}

/** 최종 승인 응답. authorized는 정확히 boolean true일 때만 승인으로 본다. */
function parseAuthorization(d: unknown): { authorized: true } | { authorized: false; problem: string } | null {
  const o = obj(d);
  if (!o) return null;
  if (o.authorized === true && Number.isInteger(o.job_version)) return { authorized: true };
  if (o.authorized === false && typeof o.problem === "string" && /^[a-z_]{1,40}$/.test(o.problem)) return { authorized: false, problem: o.problem };
  return null;
}

async function call(client: RpcClient, fn: string, params: Record<string, unknown>): Promise<Call> {
  try {
    const r = await client.rpc(fn, params);
    if (r.error) return { ok: false, error: mapDistributionDbError(r.error), lost: false };
    return { ok: true, data: r.data };
  } catch {
    return { ok: false, error: unavailableError(), lost: true };
  }
}

/** 오류 코드 → 저장 가능한 last_error.code(^[A-Z][A-Z0-9_]{0,63}$) */
function code(prefix: string, suffix: string): string {
  return `${prefix}_${suffix.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}`.slice(0, 64);
}

function threadsCode(prefix: string, e: ThreadsError): string {
  return code(prefix, e.code);
}

export async function runThreadsLiveOnce(deps: ThreadsLiveWorkerDeps): Promise<ThreadsLiveResult> {
  if (deps.liveEnabled !== true) return { status: "disabled" };
  const http = deps.http;
  if (!http) return { status: "not_ready" };
  if (deps.getKeyring().status !== "ok") return { status: "not_ready" };
  const client = deps.getClient();
  if (!client) return { status: "not_ready" };

  const worker = (deps.workerId ?? (() => `threads-live-${randomBytes(6).toString("hex")}`))();
  const lease = deps.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => new Date());

  // 1) 선점
  const claimed = await call(client, LIVE_WORKER_RPC.claim, { p_worker_id: worker, p_lease_seconds: lease });
  if (!claimed.ok) return { status: "claim_error", error: claimed.error };
  const c = parseClaim(claimed.data);
  if (!c) return { status: "claim_error", error: { code: "unexpected", token: null, sqlstate: null } };
  if (!c.claimed) return { status: "idle" };
  const { jobId, attemptId } = c;
  const base = { p_job_id: jobId, p_attempt_id: attemptId, p_worker_id: worker };

  const advance = (phase: string, extra: Record<string, unknown> = {}) =>
    call(client, LIVE_WORKER_RPC.advance, { ...base, p_to_phase: phase, p_lease_seconds: lease, ...extra });

  /** 시도를 failed로 닫는다. 닫지 못하면 interrupted(회수 규칙에 맡김). */
  const fail = async (errCode: string, policy: RetryPolicy, stage: LiveStage, cause: MappedDbError | null = null): Promise<ThreadsLiveResult> => {
    const r = await call(client, LIVE_WORKER_RPC.complete, {
      ...base,
      p_outcome: "failed",
      p_error: { code: errCode, retryable: policy !== "never", autoRetry: policy === "auto" },
      p_retry_policy: policy,
      p_summary: `threads live ${errCode} at ${stage}`,
    });
    if (r.ok && r.data === "failed") return { status: "failed", jobId, code: errCode, stage };
    return { status: "interrupted", jobId, stage, error: r.ok ? cause : r.error };
  };

  const cancel = async (stage: LiveStage): Promise<ThreadsLiveResult> => {
    const r = await call(client, LIVE_WORKER_RPC.complete, { ...base, p_outcome: "cancelled", p_summary: `threads live cancel honored at ${stage}` });
    if (r.ok && r.data === "cancelled") return { status: "cancelled", jobId, stage };
    return { status: "interrupted", jobId, stage, error: r.ok ? null : r.error };
  };

  /** 실행 시점 재검사 + credential. 문제가 있으면 시도를 닫은 결과를 돌려준다. */
  const recheck = async (stage: LiveStage): Promise<{ ok: true; ctx: Ctx; cred: WorkerCredential } | { ok: false; result: ThreadsLiveResult }> => {
    const r = await call(client, LIVE_WORKER_RPC.context, base);
    if (!r.ok) {
      if (r.lost) return { ok: false, result: { status: "interrupted", jobId, stage, error: r.error } };
      return { ok: false, result: await fail("LIVE_CONTEXT_FAILED", "operator_only", stage, r.error) };
    }
    const p = parseCtx(r.data);
    if (!p) return { ok: false, result: await fail("LIVE_CONTEXT_BAD_RESPONSE", "operator_only", stage) };
    if (!p.ok) {
      if (p.problem === "cancel_requested") return { ok: false, result: await cancel(stage) };
      return { ok: false, result: await fail(code("LIVE_PRECHECK", p.problem), "operator_only", stage) };
    }
    const cred = await readCredentialForWorker(
      { getClient: () => client, getKeyring: deps.getKeyring },
      { ownerId: p.ctx.ownerId, connectionId: p.ctx.connectionId, expectChannel: "threads" },
    );
    if (cred.status !== "ok") {
      const why = cred.status === "reauth_required" ? `REAUTH_${cred.reason}` : cred.status;
      return { ok: false, result: await fail(code("LIVE_CREDENTIAL", why), "operator_only", "credential") };
    }
    if (cred.credential.providerAccountId !== p.ctx.externalAccountId || cred.credential.connectionId !== p.ctx.connectionId) {
      return { ok: false, result: await fail("LIVE_CREDENTIAL_ACCOUNT_MISMATCH", "operator_only", "credential") };
    }
    return { ok: true, ctx: p.ctx, cred: cred.credential };
  };

  // 2)·3) 실행 시점 재검사
  const first = await recheck("context");
  if (!first.ok) return first.result;
  const text = first.ctx.body;
  if (!validateThreadsText(text)) return fail("LIVE_INVALID_TEXT", "never", "context");
  const account = first.ctx.externalAccountId;
  if (!ID_RE.test(account)) return fail("LIVE_ACCOUNT_ID_INVALID", "never", "context");

  // 4) 컨테이너: 재개면 기록된 ID를 쓰고, 아니면 요청 전 기록 → 생성 → ID 먼저 커밋
  let containerId = first.ctx.containerId;
  let phase = first.ctx.phaseReached;
  if (containerId === null) {
    if (phase !== "none") return fail("LIVE_UNEXPECTED_PHASE", "operator_only", "container_requested");
    const pre = await advance("container_requested");
    if (!pre.ok) {
      if (pre.lost) return { status: "interrupted", jobId, stage: "container_requested", error: pre.error };
      return fail("LIVE_STEP_FAILED", "operator_only", "container_requested", pre.error);
    }
    const created = await createTextContainer(http, { accessToken: first.cred.token.reveal(), threadsUserId: account, text });
    if (!created.ok) {
      const e = created.error;
      // publish 요청 전이므로 공개 글은 생기지 않는다. 확정 거절은 자동 재시도하지 않는다.
      const policy: RetryPolicy = e.code === "invalid_input" || e.code === "rejected" ? "never" : e.code === "auth" ? "operator_only" : "auto";
      return fail(threadsCode("THREADS_CONTAINER", e), policy, "container_create");
    }
    const rec = await advance("container_created", { p_provider_container_id: created.containerId });
    if (!rec.ok) {
      // ID 기록이 확인되지 않았다 → 더 진행하지 않는다(상태 조회·publish 없음).
      if (rec.lost) return { status: "interrupted", jobId, stage: "container_created", error: rec.error };
      return fail("LIVE_CONTAINER_UNRECORDED", "operator_only", "container_created", rec.error);
    }
    containerId = created.containerId;
    phase = "container_created";
  }

  // 5) 상태 조회 → ready
  if (phase !== "ready") {
    const maxPolls = Math.max(1, deps.maxPolls ?? DEFAULT_MAX_POLLS);
    let ready = false;
    for (let i = 0; i < maxPolls && !ready; i++) {
      if (i > 0) await sleep(deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
      const s = await getContainerStatus(http, { accessToken: first.cred.token.reveal(), containerId });
      if (!s.ok) {
        if (s.error.code === "auth") return fail("THREADS_STATUS_AUTH", "operator_only", "container_status");
        if (s.error.code === "invalid_input") return fail("THREADS_STATUS_INVALID_INPUT", "never", "container_status");
        continue; // 일시 오류는 남은 횟수 안에서 다시 조회(조회는 게시가 아니다)
      }
      if (s.status === "ERROR" || s.status === "EXPIRED") return fail(`THREADS_CONTAINER_${s.status}`, "auto", "container_status");
      if (s.status === "PUBLISHED") return fail("THREADS_CONTAINER_ALREADY_PUBLISHED", "operator_only", "container_status");
      const to = s.status === "FINISHED" ? "ready" : "processing";
      const r = await advance(to, { p_container_status: s.status });
      if (!r.ok) {
        if (r.lost) return { status: "interrupted", jobId, stage: "container_status", error: r.error };
        return fail("LIVE_STEP_FAILED", "operator_only", "container_status", r.error);
      }
      ready = to === "ready";
    }
    if (!ready) return fail("THREADS_CONTAINER_NOT_READY", "auto", "container_status");
  }

  // 6) publish 직전 재검사(승인·보류·취소·연결) — 기록된 컨테이너·연결이 그대로인지도 확인
  const second = await recheck("pre_publish");
  if (!second.ok) return second.result;
  if (second.ctx.containerId !== containerId || second.ctx.phaseReached !== "ready") {
    return fail("LIVE_CONTAINER_CHANGED", "operator_only", "pre_publish");
  }
  if (second.ctx.connectionId !== first.ctx.connectionId || second.ctx.externalAccountId !== account) {
    return fail("LIVE_CONNECTION_CHANGED", "operator_only", "pre_publish");
  }

  // 6b) 최종 승인 + publish 요청 기록을 한 DB 트랜잭션으로(QA-120 F1). 잠금 뒤 재검사하므로 그 전에 커밋된
  //     철회·보관·취소·연결/소유자 변경은 반드시 반영된다. {authorized:true}가 확인됐을 때만 publish를 보낸다.
  const req = await call(client, LIVE_WORKER_RPC.requestPublish, {
    ...base,
    p_expected_container_id: containerId,
    p_expected_connection_id: first.ctx.connectionId,
    p_lease_seconds: lease,
  });
  if (!req.ok) {
    // 응답 유실·오류: 승인이 확정되지 않았으므로 publish를 보내지 않는다(커밋됐다면 회수가 unknown으로 분류).
    if (req.lost) return { status: "interrupted", jobId, stage: "publish_requested", error: req.error };
    if (req.error.token === "CANCEL_REQUESTED") return cancel("publish_requested");
    return fail("LIVE_STEP_FAILED", "operator_only", "publish_requested", req.error);
  }
  const auth = parseAuthorization(req.data);
  if (!auth) return { status: "interrupted", jobId, stage: "publish_requested", error: null }; // 형식 불명 → 보내지 않음
  if (!auth.authorized) {
    if (auth.problem === "cancel_requested") return cancel("publish_requested");
    return fail(code("LIVE_PRECHECK", auth.problem), "operator_only", "publish_requested");
  }

  // 7) publish 1회 — 어떤 결과든 다시 보내지 않는다
  const published = await publishContainer(http, { accessToken: second.cred.token.reveal(), threadsUserId: account, containerId });
  if (published.kind === "rejected") {
    const policy: RetryPolicy = published.error.code === "auth" || published.error.code === "rate_limited" ? "operator_only" : "never";
    return fail(threadsCode("THREADS_PUBLISH", published.error), policy, "publish");
  }
  if (published.kind === "unknown") {
    const unknownCode = threadsCode("THREADS_PUBLISH", published.error);
    const r = await call(client, LIVE_WORKER_RPC.complete, { ...base, p_outcome: "unknown", p_summary: `${unknownCode}: publish outcome unknown, not resent` });
    if (r.ok && r.data === "unknown") return { status: "unknown", jobId, code: unknownCode };
    return { status: "uncertain", jobId, stage: "complete", postId: null, lateEvidence: "not_attempted" };
  }

  const postId = published.postId;
  const link = await getPermalink(http, { accessToken: second.cred.token.reveal(), postId });
  const permalink = link.ok ? link.permalink : null;
  const issues = permalink ? [] : [PERMALINK_UNCONFIRMED_ISSUE];
  const done = await call(client, LIVE_WORKER_RPC.complete, {
    ...base,
    p_outcome: "published",
    p_external_post_id: postId,
    p_external_url: permalink,
    p_external_account_id: account,
    p_issues: issues,
    p_summary: permalink ? "threads live published" : "threads live published (permalink unconfirmed)",
  });
  if (done.ok && done.data === "published") return { status: "published", jobId, postId, permalink, urlConfirmed: permalink !== null };
  if (done.ok && done.data === "unknown") return { status: "evidence_conflict", jobId, postId };

  // 8) 결과 반영 실패 → late evidence로 보존(재게시 없음)
  const late = await call(client, LIVE_WORKER_RPC.lateEvidence, {
    p_job_id: jobId,
    p_external_post_id: postId,
    p_external_url: permalink,
    p_external_account_id: account,
    p_observed_at: now().toISOString(),
    p_note: "threads live worker: publish confirmed by provider response, attempt result not recorded",
    p_attempt_no: first.ctx.attemptNo,
    p_issues: issues,
  });
  return { status: "uncertain", jobId, stage: "complete", postId, lateEvidence: late.ok ? "recorded" : "failed" };
}
