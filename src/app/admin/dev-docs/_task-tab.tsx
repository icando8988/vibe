import "server-only";
import { NewTaskForm, RequestCliAction } from "@/components/dev-docs/forms";
import { DevDocsShell, DEV_DOCS_BASE, EmptyList } from "@/components/dev-docs/shell";
import { RequestTable, TaskFilters, TaskTable } from "@/components/dev-docs/views";
import { filterTasks, TAB_STATUSES, type DevTab } from "@/server/dev-docs/model";
import { loadDevDocs, type SearchParams } from "./_load";

const TAB_INFO: Record<"in-progress" | "done" | "approval" | "planned", { title: string; path: string; mode: "progress" | "done" | "approval" | "planned"; description: string }> = {
  "in-progress": { title: "개발 진행 중", path: "/in-progress", mode: "progress", description: "진행 중·차단·검수 대기 작업. 차단은 사유와 재개 조건을 함께 표시합니다." },
  done: { title: "개발완료", path: "/done", mode: "done", description: "판정이 끝난 작업. 완료 판정과 배포 상태(로컬 완료·미배포·배포 완료)를 따로 표시합니다." },
  approval: { title: "개발승인 대기중", path: "/approval", mode: "approval", description: "승인하면 담당 CLI의 작업함에 반영됩니다. 착수와 선행 작업 상태를 함께 확인할 수 있습니다." },
  planned: { title: "개발 예정", path: "/planned", mode: "planned", description: "착수 전 작업. 승인된 작업과 반려된 작업도 여기 남습니다." },
};

/** 작업 목록 탭 4개(진행 중·완료·승인 대기·예정)의 공통 화면 */
export async function TaskTab({ tab, searchParams }: { tab: keyof typeof TAB_INFO; searchParams: SearchParams }) {
  const info = TAB_INFO[tab];
  const r = await loadDevDocs(searchParams, tab as DevTab, info.title);
  if ("page" in r) return r.page;
  // 목록·건수는 새 작업만(listed), 승인 요청의 선행 작업 판정은 전체(tasks) — 2026-12-06 주인님 결정 "가. 새 작업만"
  const { project, tasks, listed, requests, sp, local, flash } = r.data;
  const openApprovals = requests.filter((q) => q.type === "approval" && q.status === "open");
  const approvedRequests = requests.filter((q) => q.type === "approval" && q.decision === "approved").slice(0, 25);
  const allowed = TAB_STATUSES[tab as DevTab]!;
  const status = sp.status && (allowed as readonly string[]).includes(sp.status) ? sp.status : undefined;
  const list = filterTasks(listed, { role: sp.role, program: sp.program, status, from: sp.from, to: sp.to, q: sp.q }, allowed);
  const action = `${DEV_DOCS_BASE}${info.path}`;
  const back = `${action}${sp.role || sp.program || sp.status || sp.q || sp.from || sp.to ? `?${new URLSearchParams(Object.entries({ role: sp.role, program: sp.program, status: sp.status, q: sp.q, from: sp.from, to: sp.to }).filter(([, v]) => v) as [string, string][]).toString()}` : ""}`;
  return (
    <DevDocsShell tab={tab as DevTab} title={info.title} projectName={project.name} local={local} flash={flash} description={info.description}>
      <TaskFilters project={project} sp={sp} statuses={allowed} action={action} />
      <p className="ds-muted">
        {list.length}건 / 이 탭 전체 {listed.filter((t) => allowed.includes(t.status)).length}건
      </p>
      {list.length === 0 ? <EmptyList what="작업" /> : <TaskTable project={project} tasks={list} mode={info.mode} />}
      {tab === "approval" ? (
        <section aria-labelledby="ap-req">
          <h2 id="ap-req">처리할 승인 요청 {openApprovals.length}건</h2>
          {openApprovals.length === 0 ? <EmptyList what="처리할 승인 요청" /> : <RequestTable project={project} requests={openApprovals} action={(req) => <RequestCliAction project={project} req={req} tasks={tasks} back={back} />} />}
          {approvedRequests.length ? (
            <>
              <h3>최근 승인 및 착수 상태</h3>
              <RequestTable project={project} requests={approvedRequests} action={(req) => <RequestCliAction project={project} req={req} tasks={tasks} back={back} />} />
            </>
          ) : null}
        </section>
      ) : null}
      {tab === "planned" ? <NewTaskForm project={project} back={back} /> : null}
    </DevDocsShell>
  );
}
