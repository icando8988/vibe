import { timingSafeEqual } from "node:crypto";

/** 예약 실행 경로의 비밀 확인: Authorization 머리글이 정확히 `Bearer <CRON_SECRET>`일 때만. 비밀이 비었거나 짧으면 항상 거절. */
export function isCronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(header ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 실행 결과를 바깥에 돌려줄 때 줄 번호·개수만(오류 문장·내용 없음). */
export function summarizeRun(outcomes: readonly { kind: string; status?: string }[]) {
  const by = (k: string) => outcomes.filter((o) => o.kind === "done" && o.status === k).length;
  return {
    processed: outcomes.filter((o) => o.kind === "done").length,
    published: by("published"),
    needsHuman: by("needs_human"),
    failed: by("failed"),
    unknown: by("unknown"),
    leaseLost: outcomes.filter((o) => o.kind === "lease_lost").length,
    error: outcomes.some((o) => o.kind === "error"),
  };
}
