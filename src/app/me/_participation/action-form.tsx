"use client";
/**
 * 회원 처리 양식 하나. 서버 동작을 useActionState로 부른다(관리자 참여 화면 PpActionForm과 같은 방식).
 * - 제출 이벤트에서 직접 보낸다(실패해도 쓴 글을 지키기 위해). 보내는 동안 칸과 단추를 잠근다(두 번 누름 방지).
 * - 실패 안내는 양식 맨 위 상태 알림. 성공하면 서버가 화면을 다시 그리고 ?notice=done으로 이동한다.
 */
import { startTransition, useActionState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { INITIAL_MP_FORM_STATE, type MpAction, type MpFormState } from "./form-state";

const BARE: CSSProperties = { border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: ".9rem" };

export function MpActionForm({ action, hidden, className = "ds-mp-form", children }: { action: MpAction; hidden: Record<string, string>; className?: string; children: ReactNode }) {
  const [state, dispatch, pending] = useActionState<MpFormState, FormData>(action, INITIAL_MP_FORM_STATE);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  return (
    <form className={className} onSubmit={onSubmit} aria-busy={pending || undefined}>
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
