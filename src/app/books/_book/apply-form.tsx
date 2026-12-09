"use client";
/**
 * 책 화면 참여 신청 양식(FRONT-MEMBER-PARTICIPATION, 시안 book.html). 수량을 고르면 합계와 단추 글이 바로 바뀐다(안내용, 서버가 다시 계산).
 * - 회원 번호는 보내지 않는다(서버 동작이 세션에서 꺼냄). 정책 버전·요청 번호는 서버가 그린 숨은 칸.
 * - 동의 체크는 label 전체(44px 이상)가 눌리는 칸. 보내는 동안 잠금(두 번 누름 방지), 실패 안내는 양식 위.
 */
import { startTransition, useActionState, useState, type CSSProperties, type FormEvent } from "react";
import { StatusNotice } from "@/components/status-notice";
import { applyParticipationAction } from "@/app/me/_participation/actions";
import { INITIAL_MP_FORM_STATE, type MpFormState } from "@/app/me/_participation/form-state";

const BARE: CSSProperties = { border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: ".9rem" };
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function ApplyForm(p: {
  campaignId: string;
  slug: string;
  idempotencyKey: string;
  policyVersion: string;
  unit: number;
  shipping: number;
  maxQty: number;
  held: number;
  ebook: boolean;
  rules: string[];
}) {
  const [state, dispatch, pending] = useActionState<MpFormState, FormData>(applyParticipationAction, INITIAL_MP_FORM_STATE);
  const [qty, setQty] = useState(Math.min(1, p.maxQty));
  const options = Array.from({ length: p.maxQty }, (_, i) => i + 1);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  const hint = p.held > 0 ? `이미 ${p.held}권을 신청하셔서 ${p.maxQty}권까지 더 신청할 수 있습니다.` : `${p.maxQty}권까지 신청할 수 있습니다.`;
  return (
    <form className="ds-mp-form" onSubmit={onSubmit} aria-busy={pending || undefined}>
      {state.message && state.tone ? <StatusNotice key={state.seq} tone={state.tone} title={state.message} announce>{null}</StatusNotice> : null}
      <input type="hidden" name="campaignId" value={p.campaignId} />
      <input type="hidden" name="slug" value={p.slug} />
      <input type="hidden" name="idempotencyKey" value={p.idempotencyKey} />
      <input type="hidden" name="policyVersion" value={p.policyVersion} />
      <fieldset style={BARE} disabled={pending}>
        <label>
          수량 <span className="ds-mp-hint">{hint}</span>
          <select name="quantity" value={qty} onChange={(e) => setQty(Number(e.target.value))}>
            {options.map((n) => <option key={n} value={n}>{n}권</option>)}
          </select>
        </label>
        <dl className="ds-mp-sum">
          <dt>책값 {won(p.unit)} × {qty}권</dt>
          <dd>{won(p.unit * qty)}</dd>
          <dt>배송비</dt>
          <dd>{p.ebook ? "없음" : won(p.shipping)}</dd>
          <dt className="ds-mp-total">보내실 돈</dt>
          <dd className="ds-mp-total">{won(p.unit * qty + p.shipping)}</dd>
        </dl>
        <ul className="ds-mp-rules">
          {p.rules.map((r) => <li key={r}>{r}</li>)}
        </ul>
        <label className="ds-mp-check">
          <input type="checkbox" name="agree" required /> <span>위 내용에 동의합니다</span>
        </label>
        <button className="ds-button ds-button--primary" type="submit">{qty}권 신청하기</button>
      </fieldset>
    </form>
  );
}
