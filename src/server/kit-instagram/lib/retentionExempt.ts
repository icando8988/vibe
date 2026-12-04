// 30일 자동 삭제·조회 숨김 예외 회원(원본: 관리자·시험 계정, profiles.retention_exempt = true).
// 이식: 사이트 profiles에는 retention_exempt 열이 없다. 원본 뜻(관리자 예외)을 지켜 사이트 관리자 역할(role_assignments.role = 'admin')을 예외로 본다.
// 사이트는 관리자 전용이라 결과적으로 이 키트의 30일 자동 삭제는 관리자 자료를 지우지 않는다(자료 삭제보다 안전한 쪽).

type ExemptAdmin = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 예외 회원 id 목록. 읽지 못하면 오류를 던져 정리 전체를 멈춘다(예외 회원 자료를 잘못 지우지 않게). */
export async function loadRetentionExemptIds(admin: ExemptAdmin): Promise<Set<string>> {
  const { data, error } = await admin.from("role_assignments").select("user_id").eq("role", "admin");
  if (error) throw new Error("자동 삭제 예외 회원 목록을 읽지 못했습니다.");
  return new Set((data ?? []).map((row: { user_id: string }) => row.user_id));
}

/** PostgREST `not in` 필터 값. 빈 목록이면 null(필터를 걸지 않음). */
export function exemptInFilter(exempt: Set<string>): string | null {
  return exempt.size ? `(${Array.from(exempt).join(",")})` : null;
}

/** 이 회원이 예외 회원인지(조회 숨김을 풀 때). 읽지 못하면 false — 숨김은 지우는 것이 아니라 안전하다. */
export async function isRetentionExempt(admin: ExemptAdmin, userId: string): Promise<boolean> {
  const { data, error } = await admin.from("role_assignments").select("user_id").eq("user_id", userId).eq("role", "admin").maybeSingle();
  return !error && Boolean(data);
}
