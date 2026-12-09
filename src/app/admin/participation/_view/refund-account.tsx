"use client";
/**
 * 환불 계좌 보기(ADMIN-R3). 누를 때마다 서버가 봉투를 풀고 DB가 감사 기록을 남긴다(getRefundAccount).
 * - 계좌는 useActionState 상태에만 두고 화면을 떠나면 사라진다. '가리기'는 다시 누를 때까지 숨긴다.
 * - 회원이 아직 적지 않았으면 서버가 submitted=false를 준다 → 안내 한 줄.
 */
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { StatusNotice } from "@/components/status-notice";
import { INITIAL_REFUND_ACCOUNT_STATE, type RefundAccountAction, type RefundAccountState } from "./form-state";

export function RefundAccountView({ action, hidden }: { action: RefundAccountAction; hidden: Record<string, string> }) {
  const [state, dispatch, pending] = useActionState<RefundAccountState, FormData>(action, INITIAL_REFUND_ACCOUNT_STATE);
  const [hiddenSeq, setHiddenSeq] = useState(-1);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  const show = state.account !== null && state.seq !== hiddenSeq;
  return (
    <form className="ds-pp-form" onSubmit={onSubmit} aria-busy={pending || undefined}>
      {state.message && state.tone ? <StatusNotice key={state.seq} tone={state.tone} title={state.message} announce>{null}</StatusNotice> : null}
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <p>볼 때마다 누가 언제 봤는지 기록이 남습니다. 송금할 때만 열어 주세요. 계좌는 화면을 떠나면 사라집니다.</p>
      {show && state.account ? (
        <div role="status">
          <dl className="ds-pp-account">
            <dt>은행</dt><dd>{state.account.bankName}</dd>
            <dt>계좌번호</dt><dd className="ds-pp-account-number">{state.account.accountNumber}</dd>
            <dt>예금주</dt><dd>{state.account.holderName}</dd>
          </dl>
          {state.submittedAt ? <p className="ds-pp-hint">회원이 {state.submittedAt}에 적었습니다.</p> : null}
        </div>
      ) : null}
      <div className="ds-pp-row-btns">
        <button className="ds-button ds-button--secondary" type="submit" disabled={pending}>{show ? "다시 보기" : "환불 계좌 보기"}</button>
        {show ? <button className="ds-button ds-button--secondary" type="button" onClick={() => setHiddenSeq(state.seq)}>가리기</button> : null}
      </div>
    </form>
  );
}
