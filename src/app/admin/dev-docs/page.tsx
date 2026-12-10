import type { Metadata } from "next";
import Link from "next/link";
import styles from "@/components/dev-docs/dev-docs.module.css";
import { DevDocsShell, DEV_DOCS_BASE } from "@/components/dev-docs/shell";
import { fmt, roleLabel, taskHref, TaskStatusChip } from "@/components/dev-docs/views";
import { DEPLOY_LABEL, DEPLOY_STATES, DEV_TASKS_VISIBLE_FROM_LABEL, summarize, TASK_STATUS_LABEL, type TaskStatus } from "@/server/dev-docs/model";
import { loadDevDocs, type SearchParams } from "./_load";

export const metadata: Metadata = { title: "한눈에 보기" };
export const dynamic = "force-dynamic";

const STATUS_LINK: Record<TaskStatus, string> = {
  planned: `${DEV_DOCS_BASE}/planned`,
  awaiting_approval: `${DEV_DOCS_BASE}/approval`,
  in_progress: `${DEV_DOCS_BASE}/in-progress?status=in_progress`,
  blocked: `${DEV_DOCS_BASE}/in-progress?status=blocked`,
  in_review: `${DEV_DOCS_BASE}/in-progress?status=in_review`,
  done: `${DEV_DOCS_BASE}/done`,
};

export default async function OverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await loadDevDocs(searchParams, "overview", "한눈에 보기");
  if ("page" in r) return r.page;
  const { project, listed, hiddenCount, requests, local, flash } = r.data;
  const s = summarize(project, listed, requests, new Date());
  return (
    <DevDocsShell tab="overview" title="한눈에 보기" projectName={project.name} local={local} flash={flash} band={{ kicker: "개발 문서", photo: "adminSea", position: "62% 38%", lead: "상태별 건수, 역할별 현재 작업, 오래 갱신되지 않은 항목, 미처리 관리자 요청을 같은 원본에서 계산합니다." }}>
      <section className={styles.section} aria-labelledby="ov-status">
        <h2 id="ov-status">상태별 작업 {s.total}건</h2>
        <ul className={styles.cards}>
          {(Object.keys(STATUS_LINK) as TaskStatus[]).map((st) => (
            <li key={st}>
              <Link className={styles.card} href={STATUS_LINK[st]}>
                <span className={styles.cardNum}>{s.byStatus[st]}</span>
                <span className={styles.cardLabel}>{TASK_STATUS_LABEL[st]}</span>
              </Link>
            </li>
          ))}
          <li>
            <Link className={styles.card} href={`${DEV_DOCS_BASE}/requests?status=open`}>
              <span className={styles.cardNum}>{s.openRequests}</span>
              <span className={styles.cardLabel}>미처리 관리자 요청</span>
            </Link>
          </li>
          <li>
            <Link className={styles.card} href={`${DEV_DOCS_BASE}/requests?status=conflict`}>
              <span className={styles.cardNum}>{s.conflicts}</span>
              <span className={styles.cardLabel}>수정안 충돌</span>
            </Link>
          </li>
        </ul>
        {hiddenCount > 0 ? (
          <p className={styles.muted}>
            {DEV_TASKS_VISIBLE_FROM_LABEL} 이후 만든 작업만 셉니다. 그 전 작업 {hiddenCount}건은 목록에서 숨겼고 기록은 남아 있습니다.
          </p>
        ) : null}
        <p className={styles.muted}>
          완료 {s.byStatus.done}건의 배포: {DEPLOY_STATES.map((d) => `${DEPLOY_LABEL[d]} ${s.deploy[d]}`).join(" · ")}
        </p>
      </section>

      <section className={styles.section} aria-labelledby="ov-roles">
        <h2 id="ov-roles">역할별 현재 작업</h2>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">역할</th>
                <th scope="col">진행·차단·검수 대기</th>
                <th scope="col">마지막 갱신</th>
              </tr>
            </thead>
            <tbody>
              {s.byRole.map((row) => (
                <tr key={row.role}>
                  <td>
                    <Link className="ds-text-link" href={`${DEV_DOCS_BASE}/in-progress?role=${encodeURIComponent(row.role)}`}>
                      {roleLabel(project, row.role)}
                    </Link>
                  </td>
                  <td>
                    {row.current.length === 0
                      ? "—"
                      : row.current.map((t) => (
                          <div key={t.id}>
                            <Link className="ds-text-link" href={taskHref(t.id)}>
                              {t.id}
                            </Link>{" "}
                            <TaskStatusChip status={t.status} />
                          </div>
                        ))}
                  </td>
                  <td>{fmt(row.lastUpdated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="ov-stale">
        <h2 id="ov-stale">3일 넘게 갱신되지 않은 작업 {s.stale.length}건</h2>
        {s.stale.length === 0 ? (
          <p className={styles.muted}>없습니다.</p>
        ) : (
          <ul>
            {s.stale.map((t) => (
              <li key={t.id}>
                <Link className="ds-text-link" href={taskHref(t.id)}>
                  {t.id}
                </Link>{" "}
                {t.title} · <TaskStatusChip status={t.status} /> · 마지막 갱신 {fmt(t.updatedAt)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </DevDocsShell>
  );
}
