// 인스타 키트 v1.11 이식(사이트 관리자 기준) — 원본은 AIMaster 구독·등급·핸드폰 판정이었다.
// 배정서 MASTER-KITS-AS-IS-PORT 2항: 키트 자체 가입·구독·프로그램 권한 대신 사이트 관리자 확인.
// 판정은 DB private.is_distribution_admin()과 같은 규칙(관리자 역할 + 승인된 프로필)을 서비스 키로 확인한다.
// 로그인 세션이 없는 예약 실행(cron)에서도 "그 회원이 아직 관리자인지"를 같은 규칙으로 본다.
type SupabaseLike = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type ProgramAccessReason = "admin" | "suspended" | "none";

export interface ProgramAccessResult {
  allowed: boolean;
  reason: ProgramAccessReason;
  programId: string | null;
}

/** 순수 판정: 관리자 역할이 있고 프로필이 승인 상태여야 허용. 정지는 따로 알린다. */
export function evaluateProgramAccess(input: { isAdminRole: boolean; approvalStatus: string | null }): ProgramAccessResult {
  if (input.approvalStatus === "suspended") return { allowed: false, reason: "suspended", programId: null };
  if (input.isAdminRole && input.approvalStatus === "approved") return { allowed: true, reason: "admin", programId: null };
  return { allowed: false, reason: "none", programId: null };
}

/** 서비스 키 클라이언트로 회원의 관리자 여부를 읽는다. 읽기 실패는 거부(fail closed). slug는 원본 호출 모양 유지용. */
export async function checkProgramAccess(supabase: SupabaseLike, userId: string, _slug?: string): Promise<ProgramAccessResult> {
  try {
    const [{ data: role, error: roleError }, { data: profile, error: profileError }] = await Promise.all([
      supabase.from("role_assignments").select("role").eq("user_id", userId).eq("role", "admin").maybeSingle(),
      supabase.from("profiles").select("approval_status").eq("id", userId).maybeSingle(),
    ]);
    if (roleError || profileError) return { allowed: false, reason: "none", programId: null };
    return evaluateProgramAccess({ isAdminRole: Boolean(role), approvalStatus: (profile?.approval_status as string | undefined) ?? null });
  } catch {
    return { allowed: false, reason: "none", programId: null };
  }
}

/** 원본은 usage_logs에 사용량을 남겼다. 사이트에는 구독·사용량 제한이 없어(관리자 전용) 기록하지 않는다. */
export async function logProgramUsage(_supabase: SupabaseLike, _params: { userId: string; programId: string; action: string; quantity?: number; creditsUsed?: number; metadata?: Record<string, unknown> }) {
  return;
}
