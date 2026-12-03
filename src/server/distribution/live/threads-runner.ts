/**
 * Threads 텍스트 live 워커 수동 실행 진입점(요청 → 응답 조립) — RUN-THREADS-LIVE-ENTRYPOINT-R1(2026-11-28). 의존성 주입 순수 함수(시험 대상).
 * 워커: live/threads-worker.ts runThreadsLiveOnce(LIVE-WORKER-029, 텍스트 전용). Instagram runner와 같은 판정 틀이지만
 *   env 이름·비밀값·workerId 접두·시간 상수는 Threads 전용이다(Instagram 설정을 쓰지 않는다).
 * 라우트: POST /api/distribution/live/threads/run (src/app/api/distribution/live/threads/run/route.ts). 스케줄 등록 없음.
 *
 * 판정 순서(앞 단계가 실패하면 뒤 단계는 0회 — deps 조립·service client·키링·DB·HTTP 없음):
 *   1) 활성: DISTRIBUTION_THREADS_LIVE_ENABLED === "1" 그리고 DISTRIBUTION_THREADS_RUNNER_SECRET이 32자 이상·공백 없음.
 *      하나라도 아니면 404 {status:"not_found"} — 꺼짐과 비밀 없음은 같은 본문이라 밖에서 구분할 수 없다(기본 닫힘).
 *   2) 인증: `Authorization: Bearer <비밀값>`. sha256(고정 32바이트) 뒤 timingSafeEqual. 틀리면 401 {status:"unauthorized"}.
 *   3) 요청 형태: 쿼리 문자열·본문(content-length > 0 또는 transfer-encoding)이 있으면 400 {status:"bad_request"}.
 *      선언 헤더가 없어도 본문 스트림에 1바이트라도 있으면 400(R2, QA O1) — 첫 조각만 엿보고 즉시 취소한다(아래 bareRequest).
 *      작업·계정·본문 선택값을 받지 않는다는 계약을 "무시"가 아니라 "거절"로 드러낸다. 본문 내용은 해석하지 않는다.
 *   4) deps 조립 1회 → runThreadsLiveOnce 1회. 워커의 선점 RPC는 호출당 최대 1건만 claimed로 돌려준다.
 * 세 번째 겹인 DB live gate(distribution_live_gate)는 그대로 false다 — 닫혀 있으면 선점이 live_gate_closed hold를 걸고 idle.
 *
 * 시간 상수(Threads 전용, 요청으로 바꿀 수 없다): 공급자 timeout 5,000ms, 상태 조회 최대 6회, 조회 간격 5,000ms, lease 120초, route 120초.
 *   워커의 공급자 호출은 순차다: 컨테이너 생성 1 → 상태 조회 ≤ maxPolls → publish 1 → permalink 1.
 *   공급자 예산(HTTP timeout 합 + 대기 합, DB 시간은 포함하지 않는다 — 보장 수치가 아니다):
 *     요청 (1 + 6 + 1 + 1) = 9 × 5초 + 대기 (6 − 1) × 5초 = 45 + 25 = 70초 < route 120초(남는 50초는 RPC 약 10회 몫).
 *   lease: 선점·advance(container_requested·container_created·processing/ready)·publish 승인이 lease를 갱신한다.
 *     갱신 없이 흐르는 최장 구간은 상태 조회 연속 일시 실패 = 6 × 5초 + 5 × 5초 = 55초 ≤ lease 120초.
 *     publish 승인(갱신) → publish → permalink → complete 구간 = 2 × 5초 + RPC ≤ lease 120초.
 *   워커 기본값(조회 10회 × 2초 간격, client 기본 timeout 15초)이면 연속 실패 구간 = 10 × 15 + 9 × 2 = 168초 > lease 120초라 고정값을 준다.
 *   route가 시간 초과로 끊겨도 작업은 dispatching으로 남고 lease 만료 뒤 기존 회수·재개 규칙(publish 요청 전 단계만 재개)이 분류한다.
 *   애매한 publish(timeout·응답 유실·5xx)는 워커가 unknown으로 닫고 다시 보내지 않는다 — 이 파일은 재시도하지 않는다.
 *
 * 응답 본문은 허용 키만: status, jobId, code, stage. 토큰·게시물 ID·permalink·계정 식별자·공급자 메시지·env 이름·값·비밀값·
 *   DB 오류 원문·SQL 상태는 싣지 않는다. Cache-Control no-store. 로그를 쓰지 않는다.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { isUuid } from "../validation";
import { runThreadsLiveOnce, type ThreadsLiveResult, type ThreadsLiveWorkerDeps } from "./threads-worker";

export const THREADS_RUNNER_ENV = Object.freeze({
  enabled: "DISTRIBUTION_THREADS_LIVE_ENABLED",
  secret: "DISTRIBUTION_THREADS_RUNNER_SECRET",
} as const);
export const THREADS_RUNNER_SECRET_MIN_LENGTH = 32;

/** Threads 고정 상수(요청으로 바꿀 수 없다). route의 maxDuration 리터럴도 routeMaxDurationSeconds와 같아야 한다(시험). */
export const THREADS_RUNNER_LIMITS = Object.freeze({
  providerTimeoutMs: 5_000,
  maxPolls: 6,
  pollIntervalMs: 5_000,
  leaseSeconds: 120,
  routeMaxDurationSeconds: 120,
});

type TimeLimits = { providerTimeoutMs: number; maxPolls: number; pollIntervalMs: number };

/** 공급자 쪽 최악 시간(초): 생성 1 + 조회 maxPolls + publish 1 + permalink 1의 timeout 합 + 조회 사이 대기 합. DB 시간 제외. */
export function threadsProviderBudgetSeconds(l: TimeLimits = THREADS_RUNNER_LIMITS) {
  const requests = 1 + l.maxPolls + 1 + 1;
  return { requests, seconds: (requests * l.providerTimeoutMs + (l.maxPolls - 1) * l.pollIntervalMs) / 1000 };
}

/** 상태 조회가 연속으로 일시 실패할 때 lease 갱신 없이 흐르는 최장 시간(초). */
export function threadsPollGapSeconds(l: TimeLimits = THREADS_RUNNER_LIMITS) {
  return (l.maxPolls * l.providerTimeoutMs + (l.maxPolls - 1) * l.pollIntervalMs) / 1000;
}

/** runner가 정하는 값(liveEnabled·시간 상수)을 뺀 워커 의존성. 실제 조립은 threads-runtime.ts(server-only). */
export type ThreadsRunnerWorkerDeps = Omit<ThreadsLiveWorkerDeps, "liveEnabled" | "leaseSeconds" | "pollIntervalMs" | "maxPolls">;

export type ThreadsRunnerDeps = {
  /** 활성·인증·요청 형태 검사를 모두 통과한 뒤에만 1회 호출된다. */
  buildWorkerDeps: () => ThreadsRunnerWorkerDeps;
  /** 시험 주입용. 기본은 runThreadsLiveOnce. */
  run?: (deps: ThreadsLiveWorkerDeps) => Promise<ThreadsLiveResult>;
};

type Env = Readonly<Record<string, string | undefined>>;
export type ThreadsRunBody = { status: string; jobId?: string; code?: string; stage?: string };

const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();

function activeSecret(env: Env): string | null {
  if (env[THREADS_RUNNER_ENV.enabled] !== "1") return null;
  const secret = env[THREADS_RUNNER_ENV.secret];
  if (typeof secret !== "string" || secret.length < THREADS_RUNNER_SECRET_MIN_LENGTH || /\s/.test(secret)) return null;
  return secret;
}

function bearer(header: string | null): string | null {
  if (typeof header !== "string") return null;
  const m = /^Bearer ([^\s]+)$/.exec(header);
  return m ? (m[1] as string) : null;
}

/** 선언 없는 본문 판정에 쓰는 최대 대기(ms). 이 안에 "끝"이 확인되지 않으면 본문이 있다고 보고 거절한다(기본 닫힘). */
export const THREADS_BODY_PROBE_TIMEOUT_MS = 1_000;

/**
 * 연속 0바이트 조각 상한(R3 — RUN-THREADS-LIVE-ENTRYPOINT-R3, QA O1).
 * 0바이트 조각을 동기적으로 끝없이 내보내는 스트림은 읽기가 마이크로태스크로만 이어져 위 타이머가 굶을 수 있다.
 * 그래서 시간과 별개로 읽기 횟수 자체를 끊는다: 이만큼 연속 0바이트 조각을 받으면 cancel하고 거절한다(기본 닫힘).
 */
export const THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS = 16;

/**
 * 쿼리·본문이 없는 요청만 받는다(R2 — RUN-THREADS-LIVE-ENTRYPOINT-R2, QA O1).
 * 1) 쿼리 표시(?) → 거절. 2) transfer-encoding 있음 또는 content-length가 "0"이 아님 → 거절(스트림을 건드리지 않는다).
 * 3) 그 밖(선언 없음 또는 content-length: 0): request.body === null이면 받는다. 이미 읽힌(bodyUsed) 본문이면 거절.
 *    스트림이 있으면(Next Node 런타임은 본문 없는 POST에도 IncomingMessage 스트림을 붙인다 — next-request.js fromNodeNextRequest)
 *    reader로 첫 조각만 엿본다: 끝(done)이면 빈 본문이라 받고, 0바이트가 아닌 조각이 오면 그 즉시 cancel하고 거절한다.
 *    본문 전체를 읽거나(drain) 해석하지 않고 읽은 조각은 버린다. 제한 시간 안에 끝이 확인되지 않거나 스트림 오류면 cancel 후 거절.
 *    R3: 연속 0바이트 조각이 THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS개에 이르면 시간과 관계없이 cancel 후 거절(작업량 상한).
 */
async function bareRequest(request: Request): Promise<boolean> {
  if (request.url.includes("?")) return false;
  if (request.headers.get("transfer-encoding") !== null) return false;
  const len = request.headers.get("content-length");
  if (len !== null && len.trim() !== "0") return false;
  const stream = request.body;
  if (stream === null) return true;
  if (request.bodyUsed) return false;
  return streamIsEmpty(stream);
}

async function streamIsEmpty(stream: ReadableStream<Uint8Array>): Promise<boolean> {
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = stream.getReader();
  } catch {
    return false;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), THREADS_BODY_PROBE_TIMEOUT_MS);
  });
  try {
    let empties = 0;
    for (;;) {
      const r = await Promise.race([reader.read(), timeout]);
      if (r === "timeout") break;
      if (r.done) return true;
      if (r.value && r.value.byteLength > 0) break; // 본문 있음 — 더 읽지 않는다
      empties += 1;
      if (empties >= THREADS_BODY_PROBE_MAX_EMPTY_CHUNKS) break; // 작업량 상한 — 굶을 수 있는 타이머에 기대지 않는다
    }
  } catch {
    // 스트림 오류도 거절(기본 닫힘)
  } finally {
    clearTimeout(timer);
  }
  reader.cancel().catch(() => undefined);
  return false;
}

function respond(body: ThreadsRunBody, http: number): Response {
  const h = new Headers();
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store");
  h.set("Referrer-Policy", "no-referrer");
  h.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(body), { status: http, headers: h });
}

const CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const STAGE_RE = /^[a-z_]{1,40}$/;
/** 시도를 정상으로 닫은 결과(운영자가 따로 볼 필요 없음) → 200. 그 밖 → 503. */
const OK_STATUSES: readonly string[] = ["idle", "published", "cancelled", "failed"];
const KNOWN_STATUSES: readonly string[] = [
  "disabled", "not_ready", "idle", "claim_error", "published", "evidence_conflict", "unknown", "failed", "cancelled", "interrupted", "uncertain",
];

/** 워커 결과 → 허용 키만 담은 본문(값도 형식 검사 — 형식이 다르면 그 키를 뺀다). */
export function threadsRunBodyOf(r: ThreadsLiveResult): { body: ThreadsRunBody; http: number } {
  const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
  const status = typeof o.status === "string" && KNOWN_STATUSES.includes(o.status) ? o.status : "error";
  const body: ThreadsRunBody = { status };
  if (status !== "error") {
    if (isUuid(o.jobId)) body.jobId = o.jobId;
    if ((status === "failed" || status === "unknown") && typeof o.code === "string" && CODE_RE.test(o.code)) body.code = o.code;
    if (typeof o.stage === "string" && STAGE_RE.test(o.stage)) body.stage = o.stage;
  }
  return { body, http: OK_STATUSES.includes(status) ? 200 : 503 };
}

export async function handleThreadsRun(request: Request, env: Env, deps: ThreadsRunnerDeps): Promise<Response> {
  const secret = activeSecret(env);
  if (!secret) return respond({ status: "not_found" }, 404);
  const given = bearer(request.headers.get("authorization"));
  if (!given || !timingSafeEqual(digest(given), digest(secret))) return respond({ status: "unauthorized" }, 401);
  if (!(await bareRequest(request))) return respond({ status: "bad_request" }, 400);

  let result: ThreadsLiveResult;
  try {
    const base = deps.buildWorkerDeps();
    const run = deps.run ?? runThreadsLiveOnce;
    result = await run({
      ...base,
      liveEnabled: true,
      leaseSeconds: THREADS_RUNNER_LIMITS.leaseSeconds,
      pollIntervalMs: THREADS_RUNNER_LIMITS.pollIntervalMs,
      maxPolls: THREADS_RUNNER_LIMITS.maxPolls,
    });
  } catch {
    return respond({ status: "error" }, 503);
  }
  const { body, http } = threadsRunBodyOf(result);
  return respond(body, http);
}

/** threads-runtime.ts가 쓰는 workerId 접두(distribution_assert_worker_ref 허용 범위, 비밀·사용자 정보 없음). */
export const THREADS_RUNNER_WORKER_PREFIX = "threads-live-run-";
