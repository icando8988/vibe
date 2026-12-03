/**
 * Threads 텍스트 live 워커 수동 실행(POST 전용, 기본 비활성). RUN-THREADS-LIVE-ENTRYPOINT-R1(2026-11-28).
 * 판정·응답은 server/distribution/live/threads-runner.ts — 활성 조건·비밀값 인증·요청 형태(쿼리·본문 없음)를 통과한 뒤에만
 * 런타임(service client·키링·Threads HTTP)을 조립한다. 호출당 작업 최대 1건. 스케줄 등록 없음. 요청 본문은 읽지 않는다.
 * DB live gate(distribution_live_gate)는 그대로 false — 이 경로로는 게시가 일어나지 않는다(별도 migration으로만 연다).
 */
import "server-only";
import { handleThreadsRun } from "@/server/distribution/live/threads-runner";
import { buildThreadsWorkerDeps } from "@/server/distribution/live/threads-runtime";

export const dynamic = "force-dynamic";
// THREADS_RUNNER_LIMITS.routeMaxDurationSeconds와 같은 값(Next는 리터럴만 읽는다 — 시험이 두 값을 대조한다).
export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  return handleThreadsRun(request, process.env, { buildWorkerDeps: buildThreadsWorkerDeps });
}
