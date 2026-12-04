"use client";
/**
 * HOME-08 관리자 양식 한 개(F2). B2 서버 동작((이전 상태, 양식 값) → 다음 상태)을 useActionState로 부른다.
 * - <form action>에 넘기지 않고 제출 이벤트에서 직접 보낸다. React 19는 양식 동작이 끝나면 입력칸을 비우는데,
 *   B2는 실패 때 입력 원문을 돌려주지 않으므로(보고서 §4.3) 칸을 지키려면 이 방식이어야 한다.
 * - 보내는 동안은 칸과 버튼을 모두 잠근다(두 번 누름 방지). 실패 안내는 양식 안에 상태 알림으로 낸다.
 * - 성공하면 서버가 화면을 다시 그리고 ?notice=로 이동한다(안내는 화면 위쪽).
 * - 서버 동작이 없으면(연결 전) 잠긴 채로 둔다.
 */
import { startTransition, useActionState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { INITIAL_TRAINING_FORM_STATE } from "@/server/training/admin-core";
import { trainingNoticeView, type TrainingAdminAction, type TrainingFormState } from "./labels";

const BARE: CSSProperties = { border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: ".8rem" };
const idle: TrainingAdminAction = async (prev) => prev;

export function ActionForm({ action, children }: { action: TrainingAdminAction | undefined; children: ReactNode }) {
  const [state, dispatch, pending] = useActionState<TrainingFormState, FormData>(action ?? idle, INITIAL_TRAINING_FORM_STATE);
  const notice = trainingNoticeView(state.notice);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!action || pending) return;
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  return (
    <form className="ds-editor-fields" onSubmit={onSubmit} aria-busy={pending || undefined}>
      {notice ? (
        <StatusNotice key={state.seq} tone={notice.tone} title={notice.text} announce>{null}</StatusNotice>
      ) : null}
      <fieldset style={BARE} disabled={!action || pending}>
        {children}
      </fieldset>
    </form>
  );
}
