/**
 * 관리자 권한 승인 관리 — 순수 함수(시험 대상). BE-ADMIN-ROLE-APPROVAL-20261203.
 * - 폼 값 검증, RPC 응답 행 좁히기, DB 오류 코드(SQLSTATE) → 화면 안내 코드.
 * - 원문 오류 메시지는 화면·로그로 내보내지 않는다.
 */

export const ROLE_DECISIONS = ["approve", "reject", "suspend"] as const;
export type RoleDecision = (typeof ROLE_DECISIONS)[number];

export const ROLE_STATUSES = ["pending", "active", "approved", "rejected", "suspended"] as const;
export type RoleStatus = (typeof ROLE_STATUSES)[number];

export type RoleRequestRow = {
  userId: string;
  email: string | null;
  status: RoleStatus;
  roleGrantedAt: string;
  createdAt: string;
  emailConfirmedAt: string | null;
  statusChangedAt: string | null;
};

export type DecisionInput = { userId: string; decision: RoleDecision; expectedStatus: RoleStatus; reason: string | null };

export type RoleNotice =
  | "saved"
  | "denied"
  | "invalid"
  | "reason_required"
  | "self"
  | "conflict"
  | "not_allowed"
  | "not_found"
  | "not_ready"
  | "uncertain";

export const REASON_MAX = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function one(fd: FormData, name: string): string | null {
  const values = fd.getAll(name);
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
}

const isDecision = (v: unknown): v is RoleDecision => typeof v === "string" && (ROLE_DECISIONS as readonly string[]).includes(v);
const isStatus = (v: unknown): v is RoleStatus => typeof v === "string" && (ROLE_STATUSES as readonly string[]).includes(v);

export function validateDecision(fd: FormData): { ok: true; value: DecisionInput } | { ok: false; notice: RoleNotice } {
  const userId = one(fd, "userId");
  const decision = one(fd, "decision");
  const expected = one(fd, "expectedStatus");
  const rawReason = fd.getAll("reason");
  if (!userId || !UUID_RE.test(userId) || !isDecision(decision) || !isStatus(expected) || rawReason.length > 1) {
    return { ok: false, notice: "invalid" };
  }
  const reason = typeof rawReason[0] === "string" ? rawReason[0].trim() : "";
  if (decision !== "approve" && reason.length === 0) return { ok: false, notice: "reason_required" };
  if (reason.length > REASON_MAX) return { ok: false, notice: "invalid" };
  return {
    ok: true,
    value: { userId: userId.toLowerCase(), decision, expectedStatus: expected, reason: reason.length > 0 ? reason : null },
  };
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export function parseRoleRequests(data: unknown): RoleRequestRow[] | null {
  if (!Array.isArray(data)) return null;
  const rows: RoleRequestRow[] = [];
  for (const r of data) {
    if (!r || typeof r !== "object") return null;
    const o = r as Record<string, unknown>;
    const userId = str(o.user_id);
    const roleGrantedAt = str(o.role_granted_at);
    const createdAt = str(o.created_at);
    if (!userId || !UUID_RE.test(userId) || !isStatus(o.approval_status) || !roleGrantedAt || !createdAt) return null;
    rows.push({
      userId,
      email: str(o.email),
      status: o.approval_status,
      roleGrantedAt,
      createdAt,
      emailConfirmedAt: str(o.email_confirmed_at),
      statusChangedAt: str(o.approval_changed_at),
    });
  }
  return rows;
}

/** PostgREST 오류의 SQLSTATE와 메시지 앞부분으로 안내 코드를 고른다. 모르는 오류는 uncertain. */
export function noticeOfDbError(error: unknown): RoleNotice {
  const o = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = typeof o.code === "string" ? o.code : "";
  const message = typeof o.message === "string" ? o.message : "";
  if (code === "42501") return message.startsWith("cannot decide own") ? "self" : "denied";
  if (code === "40001") return "conflict";
  if (code === "P0002") return "not_found";
  if (code === "22023") return message.startsWith("reason is required") ? "reason_required" : "not_allowed";
  return "uncertain";
}

/** 지금 상태에서 화면에 보여 줄 결정 단추. DB의 허용 이동과 같다. */
export function decisionsFor(status: RoleStatus): RoleDecision[] {
  switch (status) {
    case "pending":
      return ["approve", "reject"];
    case "active":
      return ["approve", "reject"];
    case "approved":
      return ["suspend"];
    case "rejected":
    case "suspended":
      return ["approve"];
  }
}

export const STATUS_LABEL: Record<RoleStatus, string> = {
  pending: "승인 대기(메일 미인증)",
  active: "승인 대기(일반 회원 활성)",
  approved: "승인된 관리자",
  rejected: "거절됨",
  suspended: "정지됨",
};

export const DECISION_LABEL: Record<RoleDecision, string> = {
  approve: "관리자 승인",
  reject: "요청 거절",
  suspend: "관리자 정지",
};

export const NOTICE_TEXT: Record<RoleNotice, { tone: "info" | "warning"; text: string }> = {
  saved: { tone: "info", text: "처리했습니다." },
  denied: { tone: "warning", text: "승인된 관리자만 처리할 수 있고, 관리자 요청 계정만 대상으로 합니다." },
  invalid: { tone: "warning", text: "요청 값이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 시도해 주세요." },
  reason_required: { tone: "warning", text: "거절이나 정지는 사유를 적어야 합니다(200자 이내)." },
  self: { tone: "warning", text: "자기 계정은 여기서 바꿀 수 없습니다." },
  conflict: { tone: "warning", text: "그사이 상태가 바뀌었습니다. 목록을 다시 확인해 주세요." },
  not_allowed: { tone: "warning", text: "지금 상태에서는 할 수 없는 처리입니다." },
  not_found: { tone: "warning", text: "계정을 찾지 못했습니다." },
  not_ready: { tone: "warning", text: "서버 설정이 준비되지 않아 처리할 수 없습니다." },
  uncertain: { tone: "warning", text: "처리 결과를 확인하지 못했습니다. 목록을 새로 고쳐 상태를 확인해 주세요." },
};

export function parseNotice(raw: unknown): RoleNotice | null {
  return typeof raw === "string" && raw in NOTICE_TEXT ? (raw as RoleNotice) : null;
}
