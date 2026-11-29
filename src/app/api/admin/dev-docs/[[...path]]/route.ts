/**
 * 개발 문서 관리 읽기 API(관리자+구성원). 화면과 같은 판정(getDevDocsAccess)을 거친다.
 *   GET /api/admin/dev-docs                 요약
 *   GET /api/admin/dev-docs/tasks[/:id]     작업
 *   GET /api/admin/dev-docs/requests[/:id]  요청(상세는 처리 기록 포함)
 *   GET /api/admin/dev-docs/guidelines[/:id] 지침 색인·원문
 * 인증된 응답은 공개 캐시에 두지 않는다(private, no-store).
 */
import { NextResponse } from "next/server";
import { getDevDocsAccess } from "@/server/dev-docs/access";
import { loadGuideIndex, readGuideDoc } from "@/server/dev-docs/guidelines";
import { DevDocsError, summarize } from "@/server/dev-docs/model";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: HEADERS });

export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  const project = new URL(req.url).searchParams.get("project");
  const access = await getDevDocsAccess(project);
  if (access.kind === "denied") {
    const status = access.reason === "unauthenticated" ? 401 : access.reason === "auth_not_configured" ? 503 : 403;
    return json(status, { error: access.reason });
  }
  if (access.kind === "no_project") return json(404, { error: "no_project" });
  if (access.kind === "source_error") return json(503, { error: "source_unavailable", message: access.message });
  const store = access.store!;
  const pid = access.project.id;
  try {
    const [res, id] = path;
    if (!res) {
      const [tasks, requests] = await Promise.all([store.listTasks(pid), store.listRequests(pid)]);
      const s = summarize(access.project, tasks, requests, new Date());
      return json(200, { project: { id: pid, name: access.project.name }, byStatus: s.byStatus, openRequests: s.openRequests, conflicts: s.conflicts, deploy: s.deploy });
    }
    if (res === "tasks") {
      const tasks = await store.listTasks(pid);
      if (!id) return json(200, { tasks });
      const t = tasks.find((x) => x.id === id);
      return t ? json(200, { task: t, events: await store.listEvents(pid, "task", id) }) : json(404, { error: "not_found" });
    }
    if (res === "requests") {
      const requests = await store.listRequests(pid);
      if (!id) return json(200, { requests });
      const r = requests.find((x) => x.id === id);
      return r ? json(200, { request: r, events: await store.listEvents(pid, "request", id) }) : json(404, { error: "not_found" });
    }
    if (res === "guidelines") {
      const idx = loadGuideIndex();
      if (!idx.ok) return json(503, { error: "source_unavailable", message: idx.error });
      if (!id) return json(200, { entries: idx.index.entries });
      const e = idx.index.entries.find((x) => x.id === id);
      if (!e) return json(404, { error: "not_found" });
      const doc = readGuideDoc(e.path);
      return doc.ok ? json(200, { entry: e, hash: doc.hash, text: doc.text }) : json(503, { error: "source_unavailable", message: doc.error });
    }
    return json(404, { error: "not_found" });
  } catch (e) {
    if (e instanceof DevDocsError && e.code === "source_unavailable") return json(503, { error: "source_unavailable", message: e.message });
    return json(500, { error: "internal" });
  }
}
