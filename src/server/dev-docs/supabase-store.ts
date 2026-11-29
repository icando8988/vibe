/**
 * Supabase 저장소 — 운영 원본. 읽기는 RLS 하의 SELECT, 쓰기는 RPC public.dev_docs_commit 한 번.
 * 화면은 사용자 세션 클라이언트(관리자+구성원 RLS), CLI는 service_role 클라이언트를 넘긴다.
 * 마이그레이션: supabase/migrations/20261129120000_dev_docs.sql
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { DevDocsError, type DevEvent, type DevRequest, type Project, type Task } from "./model";
import { DuplicateKeyError, type DevDocsStore, type Op } from "./store";

const unavailable = () => new DevDocsError("source_unavailable", "작업 원본(DB)에서 불러오지 못했습니다. 연결·권한·마이그레이션 적용 여부를 확인해 주세요.");

export function mapCommitError(message: string): Error {
  const m = /dev_docs:([a-z_]+)(?::(.+))?/.exec(message);
  if (!m) return unavailable();
  switch (m[1]) {
    case "duplicate_key":
      return new DuplicateKeyError(m[2] ?? "");
    case "version_conflict":
      return new DevDocsError("version_conflict", "다른 곳에서 먼저 바뀌었습니다. 새로고침해서 최신 상태를 확인해 주세요.");
    case "not_found":
      return new DevDocsError("not_found", "대상을 찾을 수 없습니다.");
    case "forbidden":
      return new DevDocsError("forbidden", "이 프로젝트를 처리할 권한이 없습니다.");
    default:
      return new DevDocsError("invalid", "처리할 수 없는 요청입니다.");
  }
}

export class SupabaseStore implements DevDocsStore {
  readonly kind = "supabase" as const;
  private readonly db: SupabaseClient;
  constructor(db: SupabaseClient) {
    this.db = db;
  }

  async listProjects(): Promise<Project[]> {
    const { data, error } = await this.db.from("dev_projects").select("id, name, doc");
    if (error) throw unavailable();
    return (data ?? []).map((r) => ({ roles: [], programs: [], memberIds: [], ...(r.doc as object), id: r.id, name: r.name }) as Project);
  }
  async listTasks(projectId: string): Promise<Task[]> {
    const { data, error } = await this.db.from("dev_tasks").select("doc").eq("project_id", projectId);
    if (error) throw unavailable();
    return (data ?? []).map((r) => r.doc as Task);
  }
  async listRequests(projectId: string): Promise<DevRequest[]> {
    const { data, error } = await this.db.from("dev_requests").select("doc").eq("project_id", projectId);
    if (error) throw unavailable();
    return (data ?? []).map((r) => r.doc as DevRequest);
  }
  async listEvents(projectId: string, entity?: DevEvent["entity"], entityId?: string): Promise<DevEvent[]> {
    let q = this.db.from("dev_events").select("doc").eq("project_id", projectId);
    if (entity) q = q.eq("entity", entity);
    if (entityId) q = q.eq("entity_id", entityId);
    const { data, error } = await q.order("at", { ascending: true }).limit(500);
    if (error) throw unavailable();
    return (data ?? []).map((r) => r.doc as DevEvent);
  }
  async findEventByKey(projectId: string, key: string): Promise<DevEvent | null> {
    const { data, error } = await this.db.from("dev_events").select("doc").eq("project_id", projectId).eq("idempotency_key", key).maybeSingle();
    if (error) throw unavailable();
    return (data?.doc as DevEvent | undefined) ?? null;
  }
  async commit(projectId: string, ops: readonly Op[]): Promise<void> {
    const { error } = await this.db.rpc("dev_docs_commit", { p_project_id: projectId, p_ops: ops });
    if (error) throw mapCommitError(error.message ?? "");
  }
}
