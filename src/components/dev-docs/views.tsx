import Link from "next/link";
import type { ReactNode } from "react";
import {
  APPROVAL_LABEL,
  DEPLOY_LABEL,
  PRIORITY_LABEL,
  REQUEST_STATUS_LABEL,
  REQUEST_TYPE_LABEL,
  REQUEST_TYPES,
  REQUEST_STATUSES,
  TASK_STATUS_LABEL,
  type DevRequest,
  type Project,
  type RequestStatus,
  type Task,
  type TaskStatus,
} from "@/server/dev-docs/model";
import styles from "./dev-docs.module.css";
import { DEV_DOCS_BASE } from "./shell";

export const taskHref = (id: string) => `${DEV_DOCS_BASE}/tasks/${encodeURIComponent(id)}`;
export const requestHref = (id: string) => `${DEV_DOCS_BASE}/requests/${encodeURIComponent(id)}`;
export const fmt = (iso: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) : "—");
/** 처리 키: 렌더마다 새로 만든다. 같은 폼을 두 번 보내면 같은 키라 한 번만 반영된다. */
export const newKey = () => globalThis.crypto.randomUUID();

const STATUS_TONE: Record<TaskStatus, string> = {
  planned: styles.chipMuted!,
  awaiting_approval: styles.chipWarn!,
  in_progress: styles.chipOk!,
  blocked: styles.chipBad!,
  in_review: styles.chipWarn!,
  done: styles.chipOk!,
};
export function TaskStatusChip({ status }: { status: TaskStatus }) {
  return <span className={`${styles.chip} ${STATUS_TONE[status]}`}>{TASK_STATUS_LABEL[status]}</span>;
}
const REQ_TONE: Record<RequestStatus, string> = {
  open: styles.chipWarn!,
  claimed: styles.chipOk!,
  done: styles.chipMuted!,
  rejected: styles.chipMuted!,
  conflict: styles.chipBad!,
};
export function RequestStatusChip({ status }: { status: RequestStatus }) {
  return <span className={`${styles.chip} ${REQ_TONE[status]}`}>{REQUEST_STATUS_LABEL[status]}</span>;
}

export function roleLabel(project: Project, id: string) {
  return project.roles.find((r) => r.id === id)?.label ?? (id || "—");
}
export function programLabel(project: Project, id: string) {
  return project.programs.find((p) => p.id === id)?.label ?? (id || "—");
}

export function TaskTable({ project, tasks, mode }: { project: Project; tasks: readonly Task[]; mode: "progress" | "done" | "approval" | "planned" }) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">작업 ID</th>
            <th scope="col">제목</th>
            <th scope="col">프로그램</th>
            <th scope="col">담당 역할·세션</th>
            <th scope="col">상태</th>
            {mode === "done" ? <th scope="col">완료일·판정</th> : null}
            {mode === "done" ? <th scope="col">배포</th> : null}
            {mode === "planned" ? <th scope="col">우선순위·선행</th> : null}
            {mode === "planned" || mode === "approval" ? <th scope="col">승인</th> : null}
            {mode === "progress" ? <th scope="col">막힌 이유·다음 단계</th> : null}
            <th scope="col">갱신</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id}>
              <td className={styles.id}>
                <Link className="ds-text-link" href={taskHref(t.id)}>
                  {t.id}
                </Link>
              </td>
              <td>{t.title}</td>
              <td>{programLabel(project, t.program)}</td>
              <td>
                {roleLabel(project, t.role)}
                {t.session ? <div className={styles.muted}>{t.session}</div> : null}
              </td>
              <td>
                <TaskStatusChip status={t.status} />
              </td>
              {mode === "done" ? (
                <td>
                  {fmt(t.completedAt)}
                  <div className={styles.muted}>판정 {t.reviewer || "—"}</div>
                </td>
              ) : null}
              {mode === "done" ? (
                <td>
                  {DEPLOY_LABEL[t.deploy]}
                  {t.deployRef ? <div className={styles.muted}>{t.deployRef}</div> : null}
                </td>
              ) : null}
              {mode === "planned" ? (
                <td>
                  {PRIORITY_LABEL[t.priority]}
                  {t.dependsOn.length ? <div className={styles.muted}>선행 {t.dependsOn.join(", ")}</div> : null}
                </td>
              ) : null}
              {mode === "planned" || mode === "approval" ? <td>{APPROVAL_LABEL[t.approval]}</td> : null}
              {mode === "progress" ? (
                <td>
                  {t.status === "blocked" ? (
                    <>
                      <strong>차단:</strong> {t.blockedReason}
                      <div className={styles.muted}>재개 조건: {t.resumeCondition}</div>
                    </>
                  ) : (
                    t.nextStep || "—"
                  )}
                </td>
              ) : null}
              <td>{fmt(t.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RequestTable({ project, requests, action }: {
  project: Project;
  requests: readonly DevRequest[];
  action?: (request: DevRequest) => ReactNode;
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">요청 ID</th>
            <th scope="col">유형</th>
            <th scope="col">제목</th>
            <th scope="col">대상 역할</th>
            <th scope="col">연결 작업</th>
            <th scope="col">상태</th>
            <th scope="col">갱신</th>
            {action ? <th scope="col">처리</th> : null}
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => (
            <tr key={r.id}>
              <td className={styles.id}>
                <Link className="ds-text-link" href={requestHref(r.id)}>
                  {r.id}
                </Link>
              </td>
              <td>{REQUEST_TYPE_LABEL[r.type]}</td>
              <td>{r.title}</td>
              <td>{roleLabel(project, r.targetRole)}</td>
              <td className={styles.id}>
                {r.taskId ? (
                  <Link className="ds-text-link" href={taskHref(r.taskId)}>
                    {r.taskId}
                  </Link>
                ) : (
                  "—"
                )}
              </td>
              <td>
                <RequestStatusChip status={r.status} />
              </td>
              <td>{fmt(r.updatedAt)}</td>
              {action ? <td>{action(r)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** GET 필터(역할·프로그램·상태·기간·검색). 새로고침·주소 공유에 그대로 남는다. */
export function TaskFilters({ project, sp, statuses, action }: { project: Project; sp: Record<string, string | undefined>; statuses?: readonly TaskStatus[]; action: string }) {
  return (
    <form className={styles.filters} method="get" action={action} aria-label="목록 필터">
      <label>
        역할
        <select name="role" defaultValue={sp.role ?? ""}>
          <option value="">전체</option>
          {project.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        프로그램
        <select name="program" defaultValue={sp.program ?? ""}>
          <option value="">전체</option>
          {project.programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {statuses && statuses.length > 1 ? (
        <label>
          상태
          <select name="status" defaultValue={sp.status ?? ""}>
            <option value="">전체</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {TASK_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        갱신 시작
        <input type="date" name="from" defaultValue={sp.from ?? ""} />
      </label>
      <label>
        갱신 끝
        <input type="date" name="to" defaultValue={sp.to ?? ""} />
      </label>
      <label>
        검색(ID·제목)
        <input type="search" name="q" defaultValue={sp.q ?? ""} />
      </label>
      <button className={styles.btn} type="submit">
        적용
      </button>
      <Link className="ds-text-link" href={action}>
        초기화
      </Link>
    </form>
  );
}

export function RequestFilters({ project, sp, action }: { project: Project; sp: Record<string, string | undefined>; action: string }) {
  return (
    <form className={styles.filters} method="get" action={action} aria-label="요청 필터">
      <label>
        유형
        <select name="type" defaultValue={sp.type ?? ""}>
          <option value="">전체</option>
          {REQUEST_TYPES.map((t) => (
            <option key={t} value={t}>
              {REQUEST_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label>
        상태
        <select name="status" defaultValue={sp.status ?? ""}>
          <option value="">전체</option>
          {REQUEST_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REQUEST_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <label>
        대상 역할
        <select name="role" defaultValue={sp.role ?? ""}>
          <option value="">전체</option>
          {project.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        연결 작업 ID
        <input name="task" defaultValue={sp.task ?? ""} />
      </label>
      <button className={styles.btn} type="submit">
        적용
      </button>
      <Link className="ds-text-link" href={action}>
        초기화
      </Link>
    </form>
  );
}
