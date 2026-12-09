"use client";
/**
 * 처리 상자 안 양식 하나. 서버 동작을 useActionState로 부른다(훈련 기록 관리 ActionForm과 같은 방식).
 * - <form action> 대신 제출 이벤트에서 직접 보낸다. React 19 양식 동작은 끝나면 칸을 비우는데, 실패했을 때 쓴 사유를 지키기 위해서다.
 * - 보내는 동안 칸과 단추를 잠근다(두 번 누름 방지). 실패 안내는 양식 맨 위 상태 알림.
 * - 성공하면 서버가 화면을 다시 그리고 ?notice=done으로 이동한다.
 */
import { startTransition, useActionState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { INITIAL_PP_FORM_STATE, type PpAction, type PpFormState } from "./form-state";

const BARE: CSSProperties = { border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: ".6rem" };

export function PpActionForm({ action, hidden, children }: { action: PpAction; hidden: Record<string, string>; children: ReactNode }) {
  const [state, dispatch, pending] = useActionState<PpFormState, FormData>(action, INITIAL_PP_FORM_STATE);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  return (
    <form className="ds-pp-form" onSubmit={onSubmit} aria-busy={pending || undefined}>
      {state.message && state.tone ? (
        <StatusNotice key={state.seq} tone={state.tone} title={state.message} announce>{null}</StatusNotice>
      ) : null}
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <fieldset style={BARE} disabled={pending}>
        {children}
      </fieldset>
    </form>
  );
}
