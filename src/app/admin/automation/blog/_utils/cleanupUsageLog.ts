// 공용 기준 코드 `cleanup-usage-log`(2026-10-23) — 기준 파일 four-cut-comics/src/lib/cleanupUsageLog.ts.
// 사본은 직접 고치지 말고 기준만 고친 뒤 `node scripts/check-shared-modules.mjs --sync`(목록: docs/SHARED_MODULES.md).
// 30일 정리 작업이 회원별로 지운 개수를 센다. 사이트에는 programs·usage_logs 표가 없어 기록 함수(logCleanupUsage)는 뺐다(2026-12-04 이식).

export const CLEANUP_ACTION = "cleanup_expired";

/** 회원별 개수 묶음 — key는 관리자 표 이름표(images·videos·projects·tracks·posts·ideas 등) */
export type CleanupCounts = Map<string, Record<string, number>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 회원 한 명의 개수에 더한다(0 이하·회원 없음은 무시) */
export function addCleanupCount(counts: CleanupCounts, userId: string | null | undefined, key: string, n = 1): void {
  if (!userId || !(n > 0)) return;
  const m = counts.get(userId) ?? {};
  m[key] = (m[key] ?? 0) + n;
  counts.set(userId, m);
}

/** 저장소 경로 「<회원 id>/…」의 첫 폴더(회원 id 모양일 때만, 아니면 null) */
export function ownerFromPath(path: string | null | undefined): string | null {
  const first = (path ?? "").replace(/^\/+/, "").split("/")[0];
  return first && UUID.test(first) ? first : null;
}
