import type { Metadata } from "next";
import Link from "next/link";
import styles from "@/components/dev-docs/dev-docs.module.css";
import { DeployForm, NewRequestForm, TransitionForms } from "@/components/dev-docs/forms";
import { DevDocsShell, DEV_DOCS_BASE, EmptyList, SourceError } from "@/components/dev-docs/shell";
import { fmt, programLabel, RequestTable, roleLabel, TaskStatusChip } from "@/components/dev-docs/views";
import { APPROVAL_LABEL, DEPLOY_LABEL, DevDocsError, PRIORITY_LABEL, type DevEvent } from "@/server/dev-docs/model";
import { loadDevDocs, type SearchParams } from "../../_load";

export const metadata: Metadata = { title: "작업 상세" };
export const dynamic = "force-dynamic";

const TAB_OF = { planned: "planned", awaiting_approval: "approval", in_progress: "in-progress", blocked: "in-progress", in_review: "in-progress", done: "done" } as const;

export default async function TaskDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id: raw } = await params;
  const id = decodeURIComponent(raw);
  const r = await loadDevDocs(searchParams, "overview", "작업 상세");
  if ("page" in r) return r.page;
  const { project, tasks, requests, store, local, flash } = r.data;
  const task = tasks.find((t) => t.id === id);
  const back = `${DEV_DOCS_BASE}/tasks/${encodeURIComponent(id)}`;
  if (!task) {
    return (
      <DevDocsShell tab="overview" title="작업을 찾을 수 없습니다" projectName={project.name} local={local} crumbs={[{ label: id }]}>
        <p>이 프로젝트에 해당 작업이 없습니다.</p>
      </DevDocsShell>
    );
  }
  const tab = TAB_OF[task.status];
  const linked = requests.filter((q) => q.taskId === task.id);
  let events: DevEvent[] = [];
  let eventsError = "";
  try {
    events = await store.listEvents(project.id, "task", task.id);
  } catch (e) {
    eventsError = e instanceof DevDocsError ? e.message : "처리 기록을 불러오지 못했습니다.";
  }
  return (
    <DevDocsShell tab={tab} title={`${task.id} · ${task.title}`} projectName={project.name} local={local} flash={flash} crumbs={[{ label: task.id }]}>
      <dl className={styles.dl}>
        <dt>상태</dt>
        <dd>
          <TaskStatusChip status={task.status} /> · {APPROVAL_LABEL[task.approval]}
        </dd>
        <dt>프로그램</dt>
        <dd>{programLabel(project, task.program)}</dd>
        <dt>담당 역할·세션</dt>
        <dd>
          {roleLabel(project, task.role)}
          {task.session ? ` · ${task.session}` : ""}
        </dd>
        <dt>우선순위</dt>
        <dd>{PRIORITY_LABEL[task.priority]}</dd>
        <dt>선행 작업</dt>
        <dd>
          {task.dependsOn.length
            ? task.dependsOn.map((d) => (
                <Link key={d} className="ds-text-link" href={`${DEV_DOCS_BASE}/tasks/${encodeURIComponent(d)}`}>
                  {d}{" "}
                </Link>
              ))
            : "—"}
        </dd>
        <dt>허용 범위</dt>
        <dd className={styles.pre}>{task.scope || "—"}</dd>
        <dt>검수 기준</dt>
        <dd className={styles.pre}>{task.acceptance || "—"}</dd>
        <dt>다음 단계</dt>
        <dd>{task.nextStep || "—"}</dd>
        {task.blockedReason ? (
          <>
            <dt>{task.status === "blocked" ? "차단 사유" : "반려 사유"}</dt>
            <dd>
              {task.blockedReason}
              {task.resumeCondition ? ` · 재개 조건: ${task.resumeCondition}` : ""}
            </dd>
          </>
        ) : null}
        <dt>결과·검수 근거</dt>
        <dd>{task.resultLinks.length ? task.resultLinks.map((l) => <div key={l}>{l}</div>) : "—"}</dd>
        <dt>완료 판정</dt>
        <dd>{task.status === "done" ? `${task.reviewer} · ${fmt(task.completedAt)}` : "—"}</dd>
        <dt>배포</dt>
        <dd>
          {DEPLOY_LABEL[task.deploy]}
          {task.deployRef ? ` · ${task.deployRef}` : ""}
        </dd>
        <dt>등록·갱신</dt>
        <dd>
          {fmt(task.createdAt)} · {fmt(task.updatedAt)} · 버전 {task.version}
        </dd>
      </dl>

      <TransitionForms project={project} task={task} back={back} />
      {task.status === "done" ? (
        <section className={styles.section} aria-labelledby="tk-deploy">
          <h2 id="tk-deploy">배포 상태(완료와 별도)</h2>
          <DeployForm project={project} task={task} back={back} />
        </section>
      ) : null}

      <section className={styles.section} aria-labelledby="tk-req">
        <h2 id="tk-req">연결된 요청 {linked.length}건</h2>
        {linked.length === 0 ? <EmptyList what="연결된 요청" /> : <RequestTable project={project} requests={linked} />}
        <NewRequestForm project={project} back={back} taskId={task.id} />
      </section>

      <section className={styles.section} aria-labelledby="tk-hist">
        <h2 id="tk-hist">처리 기록</h2>
        {eventsError ? (
          <SourceError message={eventsError} />
        ) : (
          <ol className={styles.history}>
            {events.map((e) => (
              <li key={e.id}>
                {fmt(e.at)} · {e.actor} · {e.action}
                {e.from || e.to ? ` (${e.from ?? "—"} → ${e.to ?? "—"})` : ""}
                {e.note ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ol>
        )}
      </section>
    </DevDocsShell>
  );
}
