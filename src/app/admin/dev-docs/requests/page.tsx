import type { Metadata } from "next";
import { NewRequestForm, RequestCliAction } from "@/components/dev-docs/forms";
import { DevDocsShell, DEV_DOCS_BASE, EmptyList } from "@/components/dev-docs/shell";
import { RequestFilters, RequestTable } from "@/components/dev-docs/views";
import { filterRequests } from "@/server/dev-docs/model";
import { loadDevDocs, type SearchParams } from "../_load";

export const metadata: Metadata = { title: "관리자 실행요청" };
export const dynamic = "force-dynamic";

export default async function RequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await loadDevDocs(searchParams, "requests", "관리자 실행요청");
  if ("page" in r) return r.page;
  const { project, requests, tasks, sp, local, flash } = r.data;
  const list = filterRequests(requests, { type: sp.type, status: sp.status, role: sp.role, taskId: sp.task });
  const action = `${DEV_DOCS_BASE}/requests`;
  const query = new URLSearchParams();
  for (const key of ["project", "type", "status", "role", "task"]) if (sp[key]) query.set(key, sp[key]);
  const back = query.size ? `${action}?${query}` : action;
  return (
    <DevDocsShell
      tab="requests"
      title="관리자 실행요청"
      projectName={project.name}
      local={local}
      flash={flash}
      description="사람의 확인·실행이 필요한 로그인·설치·운영 작업, 승인, 역할 메모·지침 수정안의 처리 현황입니다. 요청 ID는 연결된 작업 화면과 같습니다."
    >
      <RequestFilters project={project} sp={sp} action={action} />
      <p className="ds-muted">
        {list.length}건 / 전체 {requests.length}건
      </p>
      {list.length === 0 ? <EmptyList what="요청" /> : <RequestTable project={project} requests={list} action={(req) => <RequestCliAction project={project} req={req} tasks={tasks} back={back} />} />}
      <NewRequestForm project={project} back={action} taskId={sp.task} />
    </DevDocsShell>
  );
}
