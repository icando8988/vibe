/**
 * 개발 문서 관리 — 순수 모델(상태·전환·집계). 운영지침: docs/dev-management/개발문서관리-운영지침.md
 * 이 파일은 외부 모듈을 import하지 않는다(CLI가 Node 타입 제거 실행으로 그대로 읽는다).
 * 작업 흐름: 예정 → (필요 시) 승인 대기 → 예정(승인됨) → 진행 중 ⇄ 차단 → 검수 대기 → 완료. 배포는 별도 상태.
 */

export type TaskStatus = "planned" | "awaiting_approval" | "in_progress" | "blocked" | "in_review" | "done";
export type ApprovalState = "not_required" | "pending" | "approved" | "rejected";
export type DeployState = "not_applicable" | "local_only" | "undeployed" | "deployed";
export type Priority = "high" | "normal" | "low";

export type RequestType = "approval" | "admin_action" | "doc_proposal" | "role_memo";
export type RequestStatus = "open" | "claimed" | "done" | "rejected" | "conflict";

export type RoleInfo = { id: string; label: string; scope: string };
export type ProgramInfo = { id: string; label: string };
export type Project = {
  id: string;
  name: string;
  roles: RoleInfo[];
  programs: ProgramInfo[];
  /** 이 프로젝트를 볼 수 있는 계정(서버에서 관리자 역할과 함께 확인) */
  memberIds: string[];
};

export type Task = {
  id: string;
  projectId: string;
  title: string;
  program: string;
  role: string;
  session: string;
  status: TaskStatus;
  approval: ApprovalState;
  priority: Priority;
  dependsOn: string[];
  scope: string;
  acceptance: string;
  nextStep: string;
  blockedReason: string;
  resumeCondition: string;
  resultLinks: string[];
  reviewer: string;
  completedAt: string | null;
  deploy: DeployState;
  deployRef: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type DocProposal = { docId: string; path: string; baseHash: string; proposedText: string; memo: string };

export type DevRequest = {
  id: string;
  projectId: string;
  taskId: string | null;
  type: RequestType;
  title: string;
  body: string;
  requester: string;
  targetRole: string;
  scope: string;
  status: RequestStatus;
  /** 승인 결정(approval 유형). 승인 사실과 실제 실행 결과를 구분한다. */
  decision: "approved" | "rejected" | null;
  handler: string;
  handledAt: string | null;
  nextCheck: string;
  resultEvidence: string;
  proposal: DocProposal | null;
  idempotencyKey: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type DevEvent = {
  id: string;
  projectId: string;
  entity: "task" | "request";
  entityId: string;
  action: string;
  from: string | null;
  to: string | null;
  actor: string;
  note: string;
  idempotencyKey: string | null;
  at: string;
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  planned: "개발 예정",
  awaiting_approval: "개발승인 대기중",
  in_progress: "개발 진행 중",
  blocked: "차단",
  in_review: "검수 대기",
  done: "개발완료",
};
export const APPROVAL_LABEL: Record<ApprovalState, string> = {
  not_required: "승인 불필요",
  pending: "승인 대기",
  approved: "승인됨",
  rejected: "반려됨",
};
export const DEPLOY_LABEL: Record<DeployState, string> = {
  not_applicable: "배포 대상 아님",
  local_only: "로컬 완료",
  undeployed: "미배포",
  deployed: "배포 완료",
};
export const REQUEST_TYPE_LABEL: Record<RequestType, string> = {
  approval: "승인",
  admin_action: "관리자 직접 실행",
  doc_proposal: "문서 수정안",
  role_memo: "역할 메모",
};
export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  open: "대기",
  claimed: "담당 처리 중",
  done: "처리 완료",
  rejected: "반려",
  conflict: "충돌",
};
export const PRIORITY_LABEL: Record<Priority, string> = { high: "높음", normal: "보통", low: "낮음" };

export const TASK_STATUSES = Object.keys(TASK_STATUS_LABEL) as TaskStatus[];
export const DEPLOY_STATES = Object.keys(DEPLOY_LABEL) as DeployState[];
export const REQUEST_TYPES = Object.keys(REQUEST_TYPE_LABEL) as RequestType[];
export const REQUEST_STATUSES = Object.keys(REQUEST_STATUS_LABEL) as RequestStatus[];

/** 탭 → 표시할 작업 상태. 차단·검수 대기는 「개발 진행 중」에서 식별한다. */
export type DevTab = "overview" | "in-progress" | "done" | "approval" | "planned" | "requests" | "guidelines";
export const TAB_STATUSES: Partial<Record<DevTab, readonly TaskStatus[]>> = {
  "in-progress": ["in_progress", "blocked", "in_review"],
  done: ["done"],
  approval: ["awaiting_approval"],
  planned: ["planned"],
};

export type TaskTransition =
  | { to: "awaiting_approval" }
  | { to: "planned"; decision: "approved" | "rejected"; reason?: string }
  | { to: "in_progress" }
  | { to: "blocked"; reason: string; resumeCondition: string }
  | { to: "in_review"; resultLinks?: string[] }
  | { to: "done"; reviewer: string; resultLinks?: string[] };

export type DevDocsErrorCode = "invalid" | "not_found" | "version_conflict" | "forbidden" | "source_unavailable";
export class DevDocsError extends Error {
  readonly code: DevDocsErrorCode;
  constructor(code: DevDocsErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "DevDocsError";
  }
}

const ALLOWED: Record<TaskStatus, readonly TaskStatus[]> = {
  planned: ["awaiting_approval", "in_progress"],
  awaiting_approval: ["planned"],
  in_progress: ["blocked", "in_review"],
  blocked: ["in_progress"],
  in_review: ["in_progress", "done"],
  done: [],
};

/** 전환 검증 후 바뀔 필드를 돌려준다(순수). 잘못된 전환은 DevDocsError("invalid"). */
export function applyTaskTransition(task: Task, t: TaskTransition, now: string): Partial<Task> {
  if (!ALLOWED[task.status].includes(t.to)) {
    throw new DevDocsError("invalid", `「${TASK_STATUS_LABEL[task.status]}」에서 「${TASK_STATUS_LABEL[t.to]}」(으)로 바꿀 수 없습니다.`);
  }
  switch (t.to) {
    case "awaiting_approval":
      return { status: "awaiting_approval", approval: "pending" };
    case "planned":
      if (t.decision === "rejected" && !t.reason?.trim()) throw new DevDocsError("invalid", "반려 사유를 적어 주세요.");
      return {
        status: "planned",
        approval: t.decision,
        blockedReason: t.decision === "rejected" ? t.reason!.trim() : "",
      };
    case "in_progress":
      if (task.status === "planned" && (task.approval === "pending" || task.approval === "rejected")) {
        throw new DevDocsError("invalid", "승인되지 않은 작업은 착수할 수 없습니다. 먼저 승인 요청을 처리해 주세요.");
      }
      return { status: "in_progress", blockedReason: "", resumeCondition: "" };
    case "blocked":
      if (!t.reason.trim() || !t.resumeCondition.trim()) throw new DevDocsError("invalid", "차단 사유와 재개 조건을 모두 적어 주세요.");
      return { status: "blocked", blockedReason: t.reason.trim(), resumeCondition: t.resumeCondition.trim() };
    case "in_review":
      return { status: "in_review", resultLinks: mergeLinks(task.resultLinks, t.resultLinks) };
    case "done": {
      const links = mergeLinks(task.resultLinks, t.resultLinks);
      if (!t.reviewer.trim()) throw new DevDocsError("invalid", "완료 판정자를 적어 주세요.");
      if (links.length === 0) throw new DevDocsError("invalid", "완료 판정에는 검수 근거(결과 문서·커밋·시험 로그)가 하나 이상 필요합니다.");
      return { status: "done", reviewer: t.reviewer.trim(), resultLinks: links, completedAt: now };
    }
  }
}

function mergeLinks(a: readonly string[], b: readonly string[] | undefined): string[] {
  const out = [...a];
  for (const l of b ?? []) {
    const v = l.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

export type Summary = {
  byStatus: Record<TaskStatus, number>;
  total: number;
  openRequests: number;
  conflicts: number;
  stale: Task[];
  byRole: { role: string; current: Task[]; lastUpdated: string | null }[];
  deploy: Record<DeployState, number>;
};

/**
 * 관리자 화면 작업 목록·숫자에 보이는 작업의 시작 시각(이 시각 이후 만든 작업만 보인다).
 * 2026-12-06 주인님 결정 "가. 새 작업만": 옛 작업은 목록에서만 숨기고 기록(dev_tasks)은 지우지 않는다.
 * 값은 2026-12-06 00:00(한국 시각). 운영 DB를 바꾸지 않고 화면에서만 거른다. 바꿀 때는 이 값 한 곳만 고친다.
 */
export const DEV_TASKS_VISIBLE_FROM = "2026-12-05T15:00:00.000Z";
/** 화면 안내용 같은 기준 날짜(한국 날짜) */
export const DEV_TASKS_VISIBLE_FROM_LABEL = "2026-12-06";

/** 목록·집계에 보일 작업. 만든 시각(createdAt)이 기준 이후인 것만, 읽을 수 없는 시각은 옛 작업으로 본다. */
export function visibleTasks(tasks: readonly Task[], from: string = DEV_TASKS_VISIBLE_FROM): Task[] {
  const cutoff = Date.parse(from);
  return tasks.filter((t) => {
    const at = Date.parse(t.createdAt);
    return Number.isFinite(at) && at >= cutoff;
  });
}

/** 한눈에 보기 집계. 목록과 같은 원본(작업·요청 배열)에서 계산한다. */
export function summarize(project: Project, tasks: readonly Task[], requests: readonly DevRequest[], now: Date, staleDays = 3): Summary {
  const byStatus = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  const deploy = Object.fromEntries(DEPLOY_STATES.map((s) => [s, 0])) as Record<DeployState, number>;
  for (const t of tasks) {
    byStatus[t.status] += 1;
    if (t.status === "done") deploy[t.deploy] += 1;
  }
  const cutoff = now.getTime() - staleDays * 86_400_000;
  const stale = tasks.filter((t) => t.status !== "done" && Date.parse(t.updatedAt) < cutoff);
  const roleIds = [...new Set([...project.roles.map((r) => r.id), ...tasks.map((t) => t.role).filter(Boolean)])];
  const byRole = roleIds.map((role) => {
    const mine = tasks.filter((t) => t.role === role);
    const current = mine.filter((t) => t.status === "in_progress" || t.status === "blocked" || t.status === "in_review");
    const lastUpdated = mine.reduce<string | null>((acc, t) => (acc === null || t.updatedAt > acc ? t.updatedAt : acc), null);
    return { role, current, lastUpdated };
  });
  return {
    byStatus,
    total: tasks.length,
    openRequests: requests.filter((r) => r.status === "open" || r.status === "claimed").length,
    conflicts: requests.filter((r) => r.status === "conflict").length,
    stale,
    byRole,
    deploy,
  };
}

export type TaskFilter = { role?: string; program?: string; status?: string; from?: string; to?: string; q?: string };

/** 목록 필터(역할·프로그램·상태·기간·검색). 기간은 갱신일 기준(YYYY-MM-DD). */
export function filterTasks(tasks: readonly Task[], f: TaskFilter, allowed?: readonly TaskStatus[]): Task[] {
  const q = f.q?.trim().toLowerCase();
  return tasks
    .filter((t) => (allowed ? allowed.includes(t.status) : true))
    .filter((t) => !f.role || t.role === f.role)
    .filter((t) => !f.program || t.program === f.program)
    .filter((t) => !f.status || t.status === f.status)
    .filter((t) => !f.from || t.updatedAt.slice(0, 10) >= f.from)
    .filter((t) => !f.to || t.updatedAt.slice(0, 10) <= f.to)
    .filter((t) => !q || t.id.toLowerCase().includes(q) || t.title.toLowerCase().includes(q))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export type RequestFilter = { type?: string; status?: string; role?: string; taskId?: string };
export function filterRequests(requests: readonly DevRequest[], f: RequestFilter): DevRequest[] {
  return requests
    .filter((r) => !f.type || r.type === f.type)
    .filter((r) => !f.status || r.status === f.status)
    .filter((r) => !f.role || r.targetRole === f.role)
    .filter((r) => !f.taskId || r.taskId === f.taskId)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/;
export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}
