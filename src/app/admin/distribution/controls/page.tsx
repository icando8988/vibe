import Link from "next/link";
import { ActionForm } from "@/components/distribution-console/action-form";
import { ConsoleShell } from "@/components/distribution-console/console-shell";
import { denyUnlessDistributionAdmin } from "@/components/distribution-console/guard";
import { HELD_NOTE, SCOPE_ORDER, SCOPE_TEXT, THREADS_OPEN_CONDITION, heldText, liveStatusOf, savedBody, toggleText } from "@/components/distribution-console/live-controls-model";
import { offReasonLines } from "@/components/distribution-console/threads-publish-model";
import { StatusNotice } from "@/components/status-notice";
import { WriteNoticeView } from "@/components/distribution-console/write-notice-view";
import { formatKst } from "@/app/admin/distribution/connections/blog-extension/format";
import { RUNTIME_CONTROL_REASON_MAX, type RuntimeControlScope } from "@/server/distribution/runtime-controls";
import { getPublishSwitchBoard, type PublishSwitchBoard, type ScopeRow } from "@/server/distribution/runtime-controls-board";
import { setLiveControlAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "게시 스위치" };

const FIELD_LABELS = { scope: "스위치", enabled: "켜기·끄기", expectedVersion: "화면 버전(새로 불러와 다시 시도)", reason: "바꾸는 이유", confirmLiveControl: "확인 칸" };

/**
 * 게시 스위치 화면(D2-d, 주인님 12-01 전용 화면 결정). 콘솔 안 화면이라 사진 띠 없음(A안 규칙, Claude-master msg_ea4ca4211bae).
 * - 상태는 Backend getPublishSwitchBoard 하나(DB 스위치 네 행 + Threads 실제 열림·이유 + 멈춘 작업 수).
 * - 스위치 네 개(전체·Threads·Instagram·블로그)의 지금 상태와 바꾸기 양식. 바꾸기는 기존 setLiveControlAction 그대로.
 * - 행이 없거나 읽지 못하면 '확인 불가'(꺼짐으로 짐작하지 않음), 그 스위치의 양식도 그리지 않는다.
 * - 멈춘 작업 풀기(D2-b)는 아직 없어 안내만 둔다.
 */
export default async function LiveControlsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const denied = await denyUnlessDistributionAdmin();
  if (denied) return denied;
  const sp = await searchParams;
  const board = await getPublishSwitchBoard();
  const body = savedBody(sp.changed);

  return (
    <ConsoleShell
      section="controls"
      title="게시 스위치"
      description="채널별 실제 게시를 막거나 엽니다. 바꿀 때마다 이유와 시각이 기록됩니다."
      crumbs={[{ label: "게시 스위치" }]}
      liveStatus={liveStatusOf(board)}
      gateNotice={<LiveNow board={board} />}
    >
      <WriteNoticeView notice={sp.notice} overrides={body ? { saved: { body } } : undefined} />
      {board.status === "ok" ? SCOPE_ORDER.map((scope) => <ScopeSection key={scope} scope={scope} row={board.rows[scope]} />) : null}
    </ConsoleShell>
  );
}

/** 이 화면 맨 위 안내: 지금 실제 게시 상태를 그대로(Tester msg_97a31ca286d1, Design msg_ca28b7ce5d20). */
function LiveNow({ board }: { board: PublishSwitchBoard }) {
  if (board.status !== "ok") {
    return (
      <StatusNotice tone="warning" title="스위치 상태를 확인하지 못했습니다">
        <p>잠시 후 이 화면을 다시 열어 주세요. 확인되기 전에는 스위치를 바꿀 수 없습니다.</p>
      </StatusNotice>
    );
  }
  const t = board.threads;
  const title = t.open === null ? "지금 실제 게시: Threads 확인 불가(스위치 기록 없음)" : t.open ? "지금 실제 게시: Threads 열림" : "지금 실제 게시: Threads 닫힘";
  return (
    <StatusNotice tone={t.open ? "info" : "warning"} title={title}>
      <p>{THREADS_OPEN_CONDITION}</p>
      {t.open === false ? (
        <ul>
          {offReasonLines(t.off).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {t.open === null ? <p>전체 게시나 Threads 스위치 기록을 찾지 못해 열림 여부를 확인할 수 없습니다.</p> : null}
      <p>Instagram은 실제 게시 기능이 아직 없어 게시되지 않습니다. 블로그는 직접 게시만 합니다.</p>
      <p>
        {`스위치가 꺼져 멈춘 작업: Threads ${heldText(t.heldJobs)}, Instagram ${heldText(board.instagram.heldJobs)}`}
      </p>
      <p>
        {HELD_NOTE} <Link className="ds-text-link" href="/admin/distribution/jobs">예약·작업 화면으로</Link>
      </p>
    </StatusNotice>
  );
}

function ScopeSection({ scope, row }: { scope: RuntimeControlScope; row: ScopeRow }) {
  const text = SCOPE_TEXT[scope];
  const id = `lc-${scope}`;
  const when = row ? formatKst(row.updatedAt) : null;
  const t = row ? toggleText(scope, row.dbOn) : null;
  return (
    <section aria-labelledby={id} className="dc-block dc-card">
      <h2 id={id}>{text.label}</h2>
      {!row ? (
        <>
          <p><strong>확인 불가</strong></p>
          <p className="ds-muted">이 스위치 기록을 찾지 못해 바꿀 수 없습니다.</p>
        </>
      ) : (
        <>
          <p>
            <strong>{row.dbOn ? "켜짐" : "꺼짐"}</strong>
          </p>
          <p className="ds-muted">{text.note}</p>
          <p className="ds-muted">마지막 변경: {when ?? "시각 확인 불가"}</p>
          <p className="ds-muted">{`이유: ${row.reason}`}</p>
        </>
      )}
      {row && t ? (
        <ActionForm action={setLiveControlAction} fieldLabels={FIELD_LABELS}>
          <input type="hidden" name="scope" value={scope} />
          <input type="hidden" name="enabled" value={t.next} />
          {/* 렌더 값 그대로: 그 사이 다른 사람이 바꾸면 서버가 충돌로 거절한다. */}
          <input type="hidden" name="expectedVersion" value={String(row.version)} />
          <label htmlFor={`${id}-reason`}>바꾸는 이유</label>
          <textarea id={`${id}-reason`} name="reason" rows={2} required maxLength={RUNTIME_CONTROL_REASON_MAX} aria-describedby={`${id}-reason-help`} />
          <p id={`${id}-reason-help`} className="ds-muted">예: 점검을 마쳐 다시 엽니다.</p>
          <label className="ds-confirm-check">
            <input type="checkbox" name="confirmLiveControl" required />
            <span>{t.confirm}</span>
          </label>
          <div className="ds-actions">
            <button type="submit" className="ds-button ds-button--primary">{t.button}</button>
          </div>
        </ActionForm>
      ) : null}
    </section>
  );
}
