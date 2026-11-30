import {
  completeAction,
  createRequestAction,
  createTaskAction,
  decideAction,
  deployAction,
  rejectAction,
  transitionAction,
} from "@/app/admin/dev-docs/actions";
import { DEPLOY_LABEL, DEPLOY_STATES, PRIORITY_LABEL, TASK_STATUS_LABEL, type DevRequest, type Project, type Task } from "@/server/dev-docs/model";
import { canDecideApproval, taskReadyForCli } from "@/server/dev-docs/inbox";
import styles from "./dev-docs.module.css";
import { newKey, roleLabel } from "./views";

/** 모든 폼 공통 숨김 값: 프로젝트·돌아갈 주소·처리 키(렌더마다 새로)·버전 */
export function Hidden({ project, back, version }: { project: Project; back: string; version?: number }) {
  return (
    <>
      <input type="hidden" name="project" value={project.id} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="key" value={newKey()} />
      {version !== undefined ? <input type="hidden" name="version" value={version} /> : null}
    </>
  );
}

export function ApproveForCliForm({ project, req, back }: { project: Project; req: DevRequest; back: string }) {
  return (
    <form action={decideAction}>
      <Hidden project={project} back={back} version={req.version} />
      <input type="hidden" name="requestId" value={req.id} />
      <input type="hidden" name="decision" value="approved" />
      <button className={styles.btn} type="submit">승인하고 CLI에 전달</button>
    </form>
  );
}

export function RequestCliAction({ project, req, tasks, back }: {
  project: Project; req: DevRequest; tasks: readonly Task[]; back: string;
}) {
  const task = tasks.find((value) => value.id === req.taskId);
  if (task && canDecideApproval(req, task)) {
    return <><div className={styles.muted}>전달 대상: {roleLabel(project, task.role)}</div><ApproveForCliForm project={project} req={req} back={back} /></>;
  }
  if (req.type === "approval" && req.decision === "approved" && task) {
    if (taskReadyForCli(task, tasks)) return <span>CLI 착수 대기 · {roleLabel(project, task.role)}</span>;
    if (task.status === "planned") return <span>선행 작업 완료 대기</span>;
    return <span>{TASK_STATUS_LABEL[task.status]}</span>;
  }
  if (req.type === "approval" && req.status === "open") return <span>연결 작업 확인 필요</span>;
  if (req.status === "open" && req.targetRole !== "admin") return <span>담당 CLI 확인 대기</span>;
  if (req.status === "open") return <span>관리자 확인 대기</span>;
  return null;
}

export function NewTaskForm({ project, back }: { project: Project; back: string }) {
  return (
    <details>
      <summary>새 작업 등록</summary>
      <form action={createTaskAction} className={styles.form}>
        <Hidden project={project} back={back} />
        <div className={styles.row}>
          <label>
            작업 ID
            <input name="id" required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{1,79}" placeholder="HOME-09" />
          </label>
          <label>
            우선순위
            <select name="priority" defaultValue="normal">
              {(["high", "normal", "low"] as const).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          제목
          <input name="title" required />
        </label>
        <div className={styles.row}>
          <label>
            프로그램
            <select name="program" required>
              {project.programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            담당 역할
            <select name="role" required>
              {project.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            담당 세션(선택)
            <input name="session" placeholder="term_…" />
          </label>
        </div>
        <label>
          선행 작업 ID(쉼표·줄바꿈 구분)
          <input name="dependsOn" />
        </label>
        <label>
          허용 파일·실행 범위
          <textarea name="scope" />
        </label>
        <label>
          완료 조건·검수 기준
          <textarea name="acceptance" />
        </label>
        <label>
          다음 첫 단계
          <input name="nextStep" />
        </label>
        <label>
          <span>
            <input type="checkbox" name="needsApproval" /> 착수 전에 관리자 승인이 필요합니다
          </span>
        </label>
        <button className={styles.btn} type="submit">
          등록
        </button>
      </form>
    </details>
  );
}

/** 현재 상태에서 가능한 전환만 보여 준다. */
export function TransitionForms({ project, task, back }: { project: Project; task: Task; back: string }) {
  const hidden = () => (
    <>
      <Hidden project={project} back={back} version={task.version} />
      <input type="hidden" name="taskId" value={task.id} />
    </>
  );
  const btn = (to: string, label: string) => (
    <form action={transitionAction}>
      {hidden()}
      <input type="hidden" name="to" value={to} />
      <button className={styles.btn} type="submit">
        {label}
      </button>
    </form>
  );
  return (
    <div className={styles.section}>
      <h2>상태 바꾸기</h2>
      <div className={styles.row}>
        {task.status === "planned" ? btn("awaiting_approval", "승인 요청 보내기") : null}
        {task.status === "planned" && task.approval !== "pending" && task.approval !== "rejected" ? btn("in_progress", "착수(진행 중)") : null}
        {task.status === "blocked" ? btn("in_progress", "재개(진행 중)") : null}
        {task.status === "in_review" ? btn("in_progress", "검수 반려(다시 진행)") : null}
      </div>
      {task.status === "planned" && task.approval === "rejected" ? (
        <p className={styles.muted}>반려된 작업입니다. 범위를 고친 뒤 승인 요청을 다시 보내 주세요.</p>
      ) : null}
      {task.status === "in_progress" ? (
        <>
          <form action={transitionAction} className={styles.form}>
            {hidden()}
            <input type="hidden" name="to" value="in_review" />
            <label>
              결과 링크(커밋·PR·결과 문서, 줄바꿈 구분)
              <textarea name="links" />
            </label>
            <button className={styles.btn} type="submit">
              검수 대기로
            </button>
          </form>
          <form action={transitionAction} className={styles.form}>
            {hidden()}
            <input type="hidden" name="to" value="blocked" />
            <label>
              차단 사유
              <input name="reason" required />
            </label>
            <label>
              재개 조건
              <input name="resume" required />
            </label>
            <button className={`${styles.btn} ${styles.btnGhost}`} type="submit">
              차단으로 표시
            </button>
          </form>
        </>
      ) : null}
      {task.status === "in_review" ? (
        <form action={transitionAction} className={styles.form}>
          {hidden()}
          <input type="hidden" name="to" value="done" />
          <label>
            완료 판정자(검수자·책임자)
            <select name="reviewer" required defaultValue="">
              <option value="" disabled>
                선택
              </option>
              {project.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            추가 검수 근거(줄바꿈 구분, 기존 결과 링크에 더함)
            <textarea name="links" />
          </label>
          <button className={styles.btn} type="submit">
            완료 판정 기록
          </button>
        </form>
      ) : null}
      {task.status === "awaiting_approval" ? <p className={styles.muted}>승인 대기 중입니다. 연결된 승인 요청에서 승인·반려합니다.</p> : null}
      {task.status === "done" ? <p className={styles.muted}>{TASK_STATUS_LABEL.done} 상태입니다. 배포 상태는 아래에서 따로 기록합니다.</p> : null}
    </div>
  );
}

export function DeployForm({ project, task, back }: { project: Project; task: Task; back: string }) {
  return (
    <form action={deployAction} className={styles.form}>
      <Hidden project={project} back={back} version={task.version} />
      <input type="hidden" name="taskId" value={task.id} />
      <div className={styles.row}>
        <label>
          배포 상태
          <select name="deploy" defaultValue={task.deploy}>
            {DEPLOY_STATES.map((d) => (
              <option key={d} value={d}>
                {DEPLOY_LABEL[d]}
              </option>
            ))}
          </select>
        </label>
        <label>
          배포 식별자(배포 ID·커밋·버전)
          <input name="deployRef" defaultValue={task.deployRef} />
        </label>
      </div>
      <button className={styles.btn} type="submit">
        배포 상태 기록
      </button>
    </form>
  );
}

export function NewRequestForm({ project, back, taskId }: { project: Project; back: string; taskId?: string }) {
  return (
    <details open={Boolean(taskId)}>
      <summary>요청 등록(승인·관리자 직접 실행·역할 메모)</summary>
      <form action={createRequestAction} className={styles.form}>
        <Hidden project={project} back={back} />
        <div className={styles.row}>
          <label>
            유형
            <select name="type" defaultValue="admin_action">
              <option value="admin_action">관리자 직접 실행(로그인·설치·운영 작업)</option>
              <option value="approval">승인(작업 연결 필요)</option>
              <option value="role_memo">역할 메모</option>
            </select>
          </label>
          <label>
            대상 역할
            <select name="targetRole" defaultValue="admin">
              {project.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            연결 작업 ID
            <input name="taskId" defaultValue={taskId ?? ""} />
          </label>
        </div>
        <label>
          제목
          <input name="title" required />
        </label>
        <label>
          구체 행동·대상 환경·선행 조건(비밀번호·인증 코드·API 키는 적지 않습니다)
          <textarea name="body" />
        </label>
        <label>
          실행 범위
          <input name="scope" />
        </label>
        <label>
          결과 확인 장소·다음 확인 조건
          <input name="nextCheck" />
        </label>
        <button className={styles.btn} type="submit">
          요청 등록
        </button>
      </form>
    </details>
  );
}

export function ProcessRequestForms({ project, req, back }: { project: Project; req: DevRequest; back: string }) {
  const hidden = () => (
    <>
      <Hidden project={project} back={back} version={req.version} />
      <input type="hidden" name="requestId" value={req.id} />
    </>
  );
  if (req.status === "done" || req.status === "rejected" || req.status === "conflict") return null;
  if (req.type === "approval") {
    return (
      <div className={styles.section}>
        <h2>승인 처리</h2>
        <div className={styles.row}>
          <form action={decideAction}>
            {hidden()}
            <input type="hidden" name="decision" value="approved" />
            <button className={styles.btn} type="submit">
              승인
            </button>
          </form>
        </div>
        <form action={decideAction} className={styles.form}>
          {hidden()}
          <input type="hidden" name="decision" value="rejected" />
          <label>
            반려 사유
            <input name="reason" required />
          </label>
          <button className={`${styles.btn} ${styles.btnGhost}`} type="submit">
            반려
          </button>
        </form>
      </div>
    );
  }
  return (
    <div className={styles.section}>
      <h2>처리 결과 기록</h2>
      {req.type === "doc_proposal" ? (
        <p className={styles.muted}>
          문서 수정안은 담당 세션이 <code>node scripts/dev-docs.mjs proposal-apply {req.id} --as &lt;역할&gt;</code>로 원문 버전을 확인해 반영합니다.
          반영되면 근거와 함께 자동 종결되고, 원문이 바뀌었으면 「충돌」로 남습니다.
        </p>
      ) : null}
      <form action={completeAction} className={styles.form}>
        {hidden()}
        <label>
          실행 결과 근거(직접 확인한 화면·커밋·로그)
          <textarea name="evidence" required />
        </label>
        <button className={styles.btn} type="submit">
          처리 완료 기록
        </button>
      </form>
      <form action={rejectAction} className={styles.form}>
        {hidden()}
        <label>
          반려·보류 사유
          <input name="reason" required />
        </label>
        <button className={`${styles.btn} ${styles.btnGhost}`} type="submit">
          반려·보류
        </button>
      </form>
    </div>
  );
}
