"use client";
/**
 * 발행 화면 양식 하나(참여·입금 PpActionForm과 같은 방식에 '누른 단추 값'만 더함).
 * - 제출 이벤트에서 직접 보낸다(실패 때 쓴 사유·주소를 지키려고). 누른 단추의 name·value(예: mode=schedule)도 함께 보낸다.
 * - 보내는 동안 칸과 단추를 잠근다(두 번 누름 방지 — 마지막 발행 재시도 0과 같은 뜻으로 화면에서도 한 번만).
 * - 실패 안내는 양식 맨 위. BLOCKED는 플랫폼별 목록, CONFLICT는 새로 불러오기 단추.
 * - 성공하면 서버가 화면을 다시 그리고 ?notice=…로 이동한다.
 */
import { startTransition, useActionState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { INITIAL_HUB_FORM_STATE, type HubAction, type HubFormState } from "./form-state";

const BARE: CSSProperties = { border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: ".6rem" };

export function HubFormNotice({ state }: { state: HubFormState }) {
  if (!state.message || !state.tone) return null;
  return (
    <StatusNotice key={state.seq} tone={state.tone} title={state.message} announce>
      {state.detail ? <p>{state.detail}</p> : null}
      {state.blocks && state.blocks.length ? (
        <ul>{state.blocks.map((b, i) => <li key={i}>{b.name}: {b.message}</li>)}</ul>
      ) : null}
      {state.reload ? (
        <p><button type="button" className="ds-button ds-button--secondary" onClick={() => window.location.reload()}>새로 불러오기</button></p>
      ) : null}
    </StatusNotice>
  );
}

export function HubForm({ action, hidden, className = "ds-pp-form", bare = false, children }: { action: HubAction; hidden: Record<string, string>; className?: string; bare?: boolean; children: ReactNode }) {
  const [state, dispatch, pending] = useActionState<HubFormState, FormData>(action, INITIAL_HUB_FORM_STATE);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const fd = new FormData(e.currentTarget, submitter instanceof HTMLElement ? submitter : undefined);
    startTransition(() => dispatch(fd));
  };
  return (
    <form className={className} onSubmit={onSubmit} aria-busy={pending || undefined}>
      <HubFormNotice state={state} />
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {bare ? <fieldset style={{ ...BARE, display: "contents" }} disabled={pending}>{children}</fieldset> : <fieldset style={BARE} disabled={pending}>{children}</fieldset>}
    </form>
  );
}
