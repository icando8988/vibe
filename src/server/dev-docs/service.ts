/**
 * 개발 문서 관리 업무 처리. 화면(Server Action)·API·CLI가 같은 함수를 쓴다.
 * - 모든 변경은 expectedVersion(동시 변경 보호)과 idempotencyKey(재전송 보호)를 받는다.
 *   같은 키가 이미 처리됐으면 아무것도 바꾸지 않고 현재 상태를 돌려준다(replayed=true).
 * - 처리 기록(DevEvent)은 변경과 같은 commit에 들어간다.
 * 외부 모듈 import 금지(CLI 직접 실행).
 */
import {
  applyTaskTransition,
  DevDocsError,
  isValidId,
  type DeployState,
  type DevEvent,
  type DevRequest,
  type DocProposal,
  type Priority,
  type Project,
  type RequestType,
  type Task,
  type TaskTransition,
} from "./model";
import { DuplicateKeyError, type DevDocsStore, type Op } from "./store";

export type Ctx = { store: DevDocsStore; projectId: string; actor: string; now?: () => Date };
type Result<T> = { value: T; replayed: boolean };

const nowIso = (ctx: Ctx) => (ctx.now ? ctx.now() : new Date()).toISOString();
const uid = () => globalThis.crypto.randomUUID();

function event(ctx: Ctx, entity: DevEvent["entity"], entityId: string, action: string, key: string | null, from: string | null, to: string | null, note = ""): Op {
  return {
    kind: "insert_event",
    event: { id: uid(), projectId: ctx.projectId, entity, entityId, action, from, to, actor: ctx.actor, note, idempotencyKey: key, at: nowIso(ctx) },
  };
}

function requireKey(key: string): string {
  const k = key.trim();
  if (k.length < 8 || k.length > 120) throw new DevDocsError("invalid", "처리 키가 올바르지 않습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.");
  return k;
}

export async function getProject(store: DevDocsStore, projectId: string): Promise<Project | null> {
  return (await store.listProjects()).find((p) => p.id === projectId) ?? null;
}

export async function getTask(ctx: Ctx, id: string): Promise<Task> {
  const t = (await ctx.store.listTasks(ctx.projectId)).find((x) => x.id === id);
  if (!t) throw new DevDocsError("not_found", `작업 ${id}를 찾을 수 없습니다.`);
  return t;
}

export async function getRequest(ctx: Ctx, id: string): Promise<DevRequest> {
  const r = (await ctx.store.listRequests(ctx.projectId)).find((x) => x.id === id);
  if (!r) throw new DevDocsError("not_found", `요청 ${id}를 찾을 수 없습니다.`);
  return r;
}

/** 같은 키로 이미 처리했으면 true. commit 중 중복 키 충돌도 재전송으로 본다. */
async function replayed(ctx: Ctx, key: string): Promise<boolean> {
  return (await ctx.store.findEventByKey(ctx.projectId, key)) !== null;
}

/** 처리 본문을 실행하되, 실패해도 같은 키가 이미 기록돼 있으면 재전송으로 본다(동시 재전송 대비). */
async function withReplay<T, R extends Result<T>>(ctx: Ctx, key: string, current: () => Promise<T>, run: () => Promise<R>): Promise<R | Result<T>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await current(), replayed: true };
  try {
    return await run();
  } catch (e) {
    if (e instanceof DevDocsError && e.code !== "source_unavailable" && (await replayed(ctx, k))) return { value: await current(), replayed: true };
    throw e;
  }
}

async function commitOnce(ctx: Ctx, key: string, ops: Op[]): Promise<boolean> {
  try {
    await ctx.store.commit(ctx.projectId, ops);
    return false;
  } catch (e) {
    // 같은 키가 동시에 두 번 들어오면 늦은 쪽은 버전 충돌이나 중복 키로 실패한다. 이미 기록돼 있으면 재전송으로 본다.
    if ((e instanceof DuplicateKeyError || (e instanceof DevDocsError && e.code === "version_conflict")) && (await replayed(ctx, key))) return true;
    throw e;
  }
}

export type NewTaskInput = {
  id: string;
  title: string;
  program: string;
  role: string;
  session?: string;
  priority?: Priority;
  dependsOn?: string[];
  scope?: string;
  acceptance?: string;
  nextStep?: string;
  needsApproval?: boolean;
};

async function createTaskInner(ctx: Ctx, input: NewTaskInput, key: string): Promise<Result<Task>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getTask(ctx, input.id), replayed: true };
  if (!isValidId(input.id)) throw new DevDocsError("invalid", "작업 ID는 영문·숫자·.-_로 2~80자입니다.");
  if (!input.title.trim()) throw new DevDocsError("invalid", "제목을 적어 주세요.");
  const project = await getProject(ctx.store, ctx.projectId);
  if (!project) throw new DevDocsError("not_found", "등록된 프로젝트가 없습니다.");
  if (input.role && !project.roles.some((r) => r.id === input.role)) throw new DevDocsError("invalid", `등록되지 않은 역할입니다: ${input.role}`);
  if (input.program && !project.programs.some((p) => p.id === input.program)) throw new DevDocsError("invalid", `등록되지 않은 프로그램입니다: ${input.program}`);
  const at = nowIso(ctx);
  const task: Task = {
    id: input.id,
    projectId: ctx.projectId,
    title: input.title.trim(),
    program: input.program,
    role: input.role,
    session: input.session?.trim() ?? "",
    status: "planned",
    approval: input.needsApproval ? "pending" : "not_required",
    priority: input.priority ?? "normal",
    dependsOn: input.dependsOn ?? [],
    scope: input.scope?.trim() ?? "",
    acceptance: input.acceptance?.trim() ?? "",
    nextStep: input.nextStep?.trim() ?? "",
    blockedReason: "",
    resumeCondition: "",
    resultLinks: [],
    reviewer: "",
    completedAt: null,
    deploy: "not_applicable",
    deployRef: "",
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
  const again = await commitOnce(ctx, k, [{ kind: "insert_task", task }, event(ctx, "task", task.id, "create", k, null, "planned")]);
  return { value: await getTask(ctx, task.id), replayed: again };
}

/** 작업 상태 전환. 승인 대기로 보낼 때는 연결된 승인 요청을 같은 commit에서 만든다. */
async function transitionTaskInner(ctx: Ctx, id: string, expectedVersion: number, t: TaskTransition, key: string, note = ""): Promise<Result<Task>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getTask(ctx, id), replayed: true };
  const task = await getTask(ctx, id);
  if (task.version !== expectedVersion) throw new DevDocsError("version_conflict", "다른 곳에서 먼저 바뀌었습니다. 새로고침해서 최신 상태를 확인해 주세요.");
  const at = nowIso(ctx);
  const patch = { ...applyTaskTransition(task, t, at), updatedAt: at };
  const ops: Op[] = [{ kind: "update_task", id, expectedVersion, patch }, event(ctx, "task", id, "transition", k, task.status, t.to, note)];
  if (t.to === "awaiting_approval") {
    const req = newRequest(ctx, {
      type: "approval",
      taskId: id,
      title: `작업 승인: ${task.title}`,
      body: note || `${id} 착수 승인을 요청합니다.`,
      targetRole: "admin",
      scope: task.scope,
    }, `${k}:approval`);
    ops.push({ kind: "insert_request", request: req }, event(ctx, "request", req.id, "create", null, null, "open"));
  }
  const again = await commitOnce(ctx, k, ops);
  return { value: await getTask(ctx, id), replayed: again };
}

async function setDeployInner(ctx: Ctx, id: string, expectedVersion: number, deploy: DeployState, deployRef: string, key: string): Promise<Result<Task>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getTask(ctx, id), replayed: true };
  const task = await getTask(ctx, id);
  if (task.version !== expectedVersion) throw new DevDocsError("version_conflict", "다른 곳에서 먼저 바뀌었습니다. 새로고침해서 최신 상태를 확인해 주세요.");
  if (deploy === "deployed" && !deployRef.trim()) throw new DevDocsError("invalid", "배포 완료에는 배포 식별자(배포 ID·커밋)가 필요합니다.");
  const at = nowIso(ctx);
  const again = await commitOnce(ctx, k, [
    { kind: "update_task", id, expectedVersion, patch: { deploy, deployRef: deployRef.trim(), updatedAt: at } },
    event(ctx, "task", id, "deploy", k, task.deploy, deploy, deployRef.trim()),
  ]);
  return { value: await getTask(ctx, id), replayed: again };
}

export type NewRequestInput = {
  type: RequestType;
  taskId?: string | null;
  title: string;
  body: string;
  targetRole: string;
  scope?: string;
  nextCheck?: string;
  proposal?: DocProposal | null;
};

function newRequest(ctx: Ctx, input: NewRequestInput, key: string): DevRequest {
  const at = nowIso(ctx);
  const stamp = at.slice(0, 10).replaceAll("-", "");
  return {
    id: `REQ-${stamp}-${uid().slice(0, 8)}`,
    projectId: ctx.projectId,
    taskId: input.taskId ?? null,
    type: input.type,
    title: input.title.trim(),
    body: input.body.trim(),
    requester: ctx.actor,
    targetRole: input.targetRole,
    scope: input.scope?.trim() ?? "",
    status: "open",
    decision: null,
    handler: "",
    handledAt: null,
    nextCheck: input.nextCheck?.trim() ?? "",
    resultEvidence: "",
    proposal: input.proposal ?? null,
    idempotencyKey: key,
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
}

/** 요청 등록. 같은 키로 다시 제출하면 처음 만든 요청을 돌려준다. */
export async function createRequest(ctx: Ctx, input: NewRequestInput, key: string): Promise<Result<DevRequest>> {
  const k = requireKey(key);
  const requests = await ctx.store.listRequests(ctx.projectId);
  const existing = requests.find((r) => r.idempotencyKey === k);
  if (existing) return { value: existing, replayed: true };
  if (!input.title.trim()) throw new DevDocsError("invalid", "요청 제목을 적어 주세요.");
  const task = input.taskId ? await getTask(ctx, input.taskId) : null;
  if (input.type === "doc_proposal" && !input.proposal) throw new DevDocsError("invalid", "문서 수정안에는 대상 문서와 원문 버전이 필요합니다.");
  const ops: Op[] = [];
  if (input.type === "approval") {
    if (!task) throw new DevDocsError("invalid", "승인 요청은 연결할 작업이 필요합니다.");
    if (requests.some((r) => r.type === "approval" && r.status === "open" && r.taskId === task.id)) {
      throw new DevDocsError("invalid", "이 작업에 처리 중인 승인 요청이 이미 있습니다.");
    }
    if (task.status !== "planned" || task.approval === "approved") {
      throw new DevDocsError("invalid", "승인되지 않은 예정 작업만 제출할 수 있습니다.");
    }
    const at = nowIso(ctx);
    const patch = { ...applyTaskTransition(task, { to: "awaiting_approval" }, at), updatedAt: at };
    ops.push({ kind: "update_task", id: task.id, expectedVersion: task.version, patch }, event(ctx, "task", task.id, "transition", null, task.status, "awaiting_approval"));
  }
  const req = newRequest(ctx, input.type === "approval" ? { ...input, targetRole: "admin" } : input, k);
  try {
    await ctx.store.commit(ctx.projectId, [...ops, { kind: "insert_request", request: req }, event(ctx, "request", req.id, "create", null, null, "open")]);
  } catch (e) {
    if (e instanceof DuplicateKeyError) return { value: await getRequest(ctx, e.existingId), replayed: true };
    throw e;
  }
  return { value: await getRequest(ctx, req.id), replayed: false };
}

async function updateRequest(ctx: Ctx, req: DevRequest, expectedVersion: number, patch: Partial<DevRequest>, k: string, action: string, note: string, extra: Op[] = []): Promise<Result<DevRequest>> {
  if (req.version !== expectedVersion) throw new DevDocsError("version_conflict", "다른 곳에서 먼저 처리했습니다. 새로고침해서 최신 상태를 확인해 주세요.");
  const at = nowIso(ctx);
  const again = await commitOnce(ctx, k, [
    { kind: "update_request", id: req.id, expectedVersion, patch: { ...patch, updatedAt: at } },
    event(ctx, "request", req.id, action, k, req.status, patch.status ?? req.status, note),
    ...extra,
  ]);
  return { value: await getRequest(ctx, req.id), replayed: again };
}

/** 승인 요청 결정(관리자). 연결된 작업이 승인 대기면 같은 commit에서 예정(승인됨/반려됨)으로 보낸다. */
async function decideApprovalInner(ctx: Ctx, requestId: string, expectedVersion: number, decision: "approved" | "rejected", reason: string, key: string): Promise<Result<DevRequest>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getRequest(ctx, requestId), replayed: true };
  const req = await getRequest(ctx, requestId);
  if (req.type !== "approval") throw new DevDocsError("invalid", "승인 요청이 아닙니다.");
  if (req.status !== "open") throw new DevDocsError("invalid", "이미 처리된 요청입니다.");
  if (decision === "rejected" && !reason.trim()) throw new DevDocsError("invalid", "반려 사유를 적어 주세요.");
  const extra: Op[] = [];
  if (!req.taskId) throw new DevDocsError("invalid", "승인 요청에 연결된 작업이 없습니다.");
  const task = await getTask(ctx, req.taskId);
  if (task.status !== "awaiting_approval" || task.approval !== "pending") {
    throw new DevDocsError("invalid", "연결된 작업이 승인 대기 상태가 아닙니다.");
  }
  const at = nowIso(ctx);
  const patch = { ...applyTaskTransition(task, { to: "planned", decision, reason }, at), updatedAt: at };
  extra.push({ kind: "update_task", id: task.id, expectedVersion: task.version, patch }, event(ctx, "task", task.id, "approval", `${k}:task`, task.status, "planned", decision));
  return updateRequest(
    ctx,
    req,
    expectedVersion,
    { status: decision === "approved" ? "done" : "rejected", decision, handler: ctx.actor, handledAt: nowIso(ctx), resultEvidence: reason.trim() },
    k,
    decision,
    reason.trim(),
    extra,
  );
}

/** 담당 세션이 요청을 맡는다(대기 → 담당 처리 중). 다른 세션이 이미 맡았으면 버전 충돌. */
async function claimRequestInner(ctx: Ctx, requestId: string, expectedVersion: number, key: string): Promise<Result<DevRequest>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getRequest(ctx, requestId), replayed: true };
  const req = await getRequest(ctx, requestId);
  if (req.status !== "open") throw new DevDocsError("invalid", `대기 중인 요청만 맡을 수 있습니다(현재: ${req.status}).`);
  return updateRequest(ctx, req, expectedVersion, { status: "claimed", handler: ctx.actor }, k, "claim", "");
}

/** 처리 완료 기록(관리자 직접 실행·역할 메모·문서 수정안 공통). 실제 결과 근거가 필요하다. */
async function completeRequestInner(ctx: Ctx, requestId: string, expectedVersion: number, evidence: string, key: string): Promise<Result<DevRequest>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getRequest(ctx, requestId), replayed: true };
  const req = await getRequest(ctx, requestId);
  if (req.type === "approval") throw new DevDocsError("invalid", "승인 요청은 승인·반려로 처리합니다.");
  if (req.status !== "open" && req.status !== "claimed") throw new DevDocsError("invalid", "이미 종결된 요청입니다.");
  if (!evidence.trim()) throw new DevDocsError("invalid", "실행 결과 근거(확인한 화면·커밋·로그)를 적어 주세요.");
  return updateRequest(ctx, req, expectedVersion, { status: "done", handler: ctx.actor, handledAt: nowIso(ctx), resultEvidence: evidence.trim() }, k, "complete", evidence.trim());
}

async function rejectRequestInner(ctx: Ctx, requestId: string, expectedVersion: number, reason: string, key: string): Promise<Result<DevRequest>> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) return { value: await getRequest(ctx, requestId), replayed: true };
  const req = await getRequest(ctx, requestId);
  if (req.type === "approval") throw new DevDocsError("invalid", "승인 요청은 승인·반려로 처리합니다.");
  if (req.status === "done" || req.status === "rejected") throw new DevDocsError("invalid", "이미 종결된 요청입니다.");
  if (!reason.trim()) throw new DevDocsError("invalid", "반려·보류 사유를 적어 주세요.");
  return updateRequest(ctx, req, expectedVersion, { status: "rejected", handler: ctx.actor, handledAt: nowIso(ctx), resultEvidence: reason.trim() }, k, "reject", reason.trim());
}

export type DocIo = {
  read(path: string): { text: string; hash: string } | null;
  write(path: string, text: string): { hash: string };
};

/**
 * 문서 수정안 반영(담당 세션). 원문 해시가 수정안 기준과 다르면 덮어쓰지 않고 「충돌」로 기록한다.
 * 같으면 원문을 수정안으로 바꾸고 새 해시와 근거를 남겨 종결한다.
 */
export async function applyProposal(ctx: Ctx, requestId: string, expectedVersion: number, io: DocIo, evidence: string, key: string): Promise<Result<DevRequest> & { outcome: "applied" | "conflict" }> {
  const k = requireKey(key);
  if (await replayed(ctx, k)) {
    const r = await getRequest(ctx, requestId);
    return { value: r, replayed: true, outcome: r.status === "conflict" ? "conflict" : "applied" };
  }
  const req = await getRequest(ctx, requestId);
  if (req.type !== "doc_proposal" || !req.proposal) throw new DevDocsError("invalid", "문서 수정안 요청이 아닙니다.");
  if (req.status !== "open" && req.status !== "claimed") throw new DevDocsError("invalid", "이미 종결된 요청입니다.");
  const cur = io.read(req.proposal.path);
  if (!cur) throw new DevDocsError("source_unavailable", `원문을 읽을 수 없습니다: ${req.proposal.path}`);
  if (cur.hash !== req.proposal.baseHash) {
    const note = `원문이 수정안 기준 이후 바뀌었습니다(기준 ${req.proposal.baseHash.slice(0, 12)} → 현재 ${cur.hash.slice(0, 12)}). 덮어쓰지 않았습니다. 재개 조건: 관리자가 최신 원문으로 수정안을 다시 작성.`;
    const r = await updateRequest(ctx, req, expectedVersion, { status: "conflict", handler: ctx.actor, handledAt: nowIso(ctx), resultEvidence: note }, k, "conflict", note);
    return { ...r, outcome: "conflict" };
  }
  const written = io.write(req.proposal.path, req.proposal.proposedText);
  const proof = `반영: ${req.proposal.path} ${cur.hash.slice(0, 12)} → ${written.hash.slice(0, 12)}${evidence.trim() ? ` · ${evidence.trim()}` : ""}`;
  const r = await updateRequest(ctx, req, expectedVersion, { status: "done", handler: ctx.actor, handledAt: nowIso(ctx), resultEvidence: proof }, k, "apply", proof);
  return { ...r, outcome: "applied" };
}

// 바깥 함수: 재전송 감싸기(withReplay)를 거친다.
export async function createTask(ctx: Ctx, input: NewTaskInput, key: string): Promise<Result<Task>> {
  return withReplay(ctx, key, () => getTask(ctx, input.id), () => createTaskInner(ctx, input, key));
}
export async function transitionTask(ctx: Ctx, id: string, expectedVersion: number, t: TaskTransition, key: string, note = ""): Promise<Result<Task>> {
  return withReplay(ctx, key, () => getTask(ctx, id), () => transitionTaskInner(ctx, id, expectedVersion, t, key, note));
}
export async function setDeploy(ctx: Ctx, id: string, expectedVersion: number, deploy: DeployState, deployRef: string, key: string): Promise<Result<Task>> {
  return withReplay(ctx, key, () => getTask(ctx, id), () => setDeployInner(ctx, id, expectedVersion, deploy, deployRef, key));
}
export async function decideApproval(ctx: Ctx, requestId: string, expectedVersion: number, decision: "approved" | "rejected", reason: string, key: string): Promise<Result<DevRequest>> {
  return withReplay(ctx, key, () => getRequest(ctx, requestId), () => decideApprovalInner(ctx, requestId, expectedVersion, decision, reason, key));
}
export async function claimRequest(ctx: Ctx, requestId: string, expectedVersion: number, key: string): Promise<Result<DevRequest>> {
  return withReplay(ctx, key, () => getRequest(ctx, requestId), () => claimRequestInner(ctx, requestId, expectedVersion, key));
}
export async function completeRequest(ctx: Ctx, requestId: string, expectedVersion: number, evidence: string, key: string): Promise<Result<DevRequest>> {
  return withReplay(ctx, key, () => getRequest(ctx, requestId), () => completeRequestInner(ctx, requestId, expectedVersion, evidence, key));
}
export async function rejectRequest(ctx: Ctx, requestId: string, expectedVersion: number, reason: string, key: string): Promise<Result<DevRequest>> {
  return withReplay(ctx, key, () => getRequest(ctx, requestId), () => rejectRequestInner(ctx, requestId, expectedVersion, reason, key));
}
