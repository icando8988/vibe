/**
 * 개발 문서 관리 저장 계층 계약. 모든 쓰기는 commit(ops) 한 번으로 묶여 전부 반영되거나 전부 거절된다.
 * - update_*: expectedVersion이 현재 버전과 다르면 version_conflict(동시 변경 보호)
 * - insert_request: 같은 프로젝트에 같은 idempotencyKey가 있으면 duplicate_key(중복 제출 보호)
 * - insert_event: idempotencyKey가 있으면 프로젝트 안에서 유일(같은 처리 재전송 보호)
 * 구현: 메모리(시험), 로컬 파일(개발 서버·CLI), Supabase RPC dev_docs_commit(운영).
 * 외부 모듈 import 금지(CLI 직접 실행).
 */
import { DevDocsError, type DevEvent, type DevRequest, type Project, type Task } from "./model";

export type Op =
  | { kind: "upsert_project"; project: Project }
  | { kind: "insert_task"; task: Task }
  | { kind: "update_task"; id: string; expectedVersion: number; patch: Partial<Task> }
  | { kind: "insert_request"; request: DevRequest }
  | { kind: "update_request"; id: string; expectedVersion: number; patch: Partial<DevRequest> }
  | { kind: "insert_event"; event: DevEvent };

export class DuplicateKeyError extends Error {
  readonly existingId: string;
  constructor(existingId: string) {
    super("duplicate_key");
    this.existingId = existingId;
    this.name = "DuplicateKeyError";
  }
}

export interface DevDocsStore {
  readonly kind: "memory" | "file" | "supabase";
  listProjects(): Promise<Project[]>;
  listTasks(projectId: string): Promise<Task[]>;
  listRequests(projectId: string): Promise<DevRequest[]>;
  listEvents(projectId: string, entity?: DevEvent["entity"], entityId?: string): Promise<DevEvent[]>;
  findEventByKey(projectId: string, key: string): Promise<DevEvent | null>;
  commit(projectId: string, ops: readonly Op[]): Promise<void>;
}

export type StoreData = { projects: Project[]; tasks: Task[]; requests: DevRequest[]; events: DevEvent[] };

export function emptyData(): StoreData {
  return { projects: [], tasks: [], requests: [], events: [] };
}

/** ops를 data에 적용한다(실패 시 data를 바꾸지 않도록 호출부가 복사본을 넘긴다). */
export function applyOps(data: StoreData, projectId: string, ops: readonly Op[]): void {
  for (const op of ops) {
    switch (op.kind) {
      case "upsert_project": {
        const i = data.projects.findIndex((p) => p.id === op.project.id);
        if (i >= 0) data.projects[i] = op.project;
        else data.projects.push(op.project);
        break;
      }
      case "insert_task":
        if (data.tasks.some((t) => t.projectId === projectId && t.id === op.task.id)) {
          throw new DevDocsError("invalid", `작업 ID ${op.task.id}가 이미 있습니다.`);
        }
        data.tasks.push({ ...op.task, projectId });
        break;
      case "update_task": {
        const i = data.tasks.findIndex((t) => t.projectId === projectId && t.id === op.id);
        if (i < 0) throw new DevDocsError("not_found", `작업 ${op.id}를 찾을 수 없습니다.`);
        const cur = data.tasks[i]!;
        if (cur.version !== op.expectedVersion) throw versionConflict();
        data.tasks[i] = { ...cur, ...op.patch, id: cur.id, projectId, version: cur.version + 1 };
        break;
      }
      case "insert_request": {
        const dup = data.requests.find((r) => r.projectId === projectId && r.idempotencyKey === op.request.idempotencyKey);
        if (dup) throw new DuplicateKeyError(dup.id);
        if (data.requests.some((r) => r.projectId === projectId && r.id === op.request.id)) {
          throw new DevDocsError("invalid", `요청 ID ${op.request.id}가 이미 있습니다.`);
        }
        data.requests.push({ ...op.request, projectId });
        break;
      }
      case "update_request": {
        const i = data.requests.findIndex((r) => r.projectId === projectId && r.id === op.id);
        if (i < 0) throw new DevDocsError("not_found", `요청 ${op.id}를 찾을 수 없습니다.`);
        const cur = data.requests[i]!;
        if (cur.version !== op.expectedVersion) throw versionConflict();
        data.requests[i] = { ...cur, ...op.patch, id: cur.id, projectId, version: cur.version + 1 };
        break;
      }
      case "insert_event": {
        const k = op.event.idempotencyKey;
        if (k && data.events.some((e) => e.projectId === projectId && e.idempotencyKey === k)) {
          throw new DuplicateKeyError(op.event.entityId);
        }
        data.events.push({ ...op.event, projectId });
        break;
      }
    }
  }
}

function versionConflict(): DevDocsError {
  return new DevDocsError("version_conflict", "다른 곳에서 먼저 바뀌었습니다. 새로고침해서 최신 상태를 확인해 주세요.");
}

export function readFromData(data: StoreData) {
  return {
    listProjects: async () => structuredClone(data.projects),
    listTasks: async (projectId: string) => structuredClone(data.tasks.filter((t) => t.projectId === projectId)),
    listRequests: async (projectId: string) => structuredClone(data.requests.filter((r) => r.projectId === projectId)),
    listEvents: async (projectId: string, entity?: DevEvent["entity"], entityId?: string) =>
      structuredClone(
        data.events.filter((e) => e.projectId === projectId && (!entity || e.entity === entity) && (!entityId || e.entityId === entityId)),
      ),
    findEventByKey: async (projectId: string, key: string) =>
      structuredClone(data.events.find((e) => e.projectId === projectId && e.idempotencyKey === key) ?? null),
  };
}

/** 시험용 메모리 저장소. commit은 복사본에 적용한 뒤 성공했을 때만 바꾼다. */
export class MemoryStore implements DevDocsStore {
  readonly kind = "memory" as const;
  private data: StoreData;
  constructor(initial?: StoreData) {
    this.data = initial ? structuredClone(initial) : emptyData();
  }
  listProjects() {
    return readFromData(this.data).listProjects();
  }
  listTasks(p: string) {
    return readFromData(this.data).listTasks(p);
  }
  listRequests(p: string) {
    return readFromData(this.data).listRequests(p);
  }
  listEvents(p: string, e?: DevEvent["entity"], id?: string) {
    return readFromData(this.data).listEvents(p, e, id);
  }
  findEventByKey(p: string, k: string) {
    return readFromData(this.data).findEventByKey(p, k);
  }
  async commit(projectId: string, ops: readonly Op[]) {
    const next = structuredClone(this.data);
    applyOps(next, projectId, ops);
    this.data = next;
  }
}
