/**
 * 내 참여 신청 목록과 처리 상자(FRONT-MEMBER-PARTICIPATION). 무엇을 보일지는 labels.ts rowView가 정한다(서버 칸 기준).
 * Design 시안 me.html 짜임새: li.ds-mp-order > 머리(h3·요약) > 딱지 > 문장 > 단추·접힌 처리 상자.
 */
import Link from "next/link";
import { MpActionForm } from "./action-form";
import { cancelParticipationAction, refundAccountAction, reportPaymentAction } from "./actions";
import { kstDateTime, orderMeta, rowView, type Badge, type MemberOrder, type Part } from "./labels";

const TONE: Record<Badge["tone"], string> = { todo: " ds-mp-badge--todo", ok: " ds-mp-badge--ok", bad: " ds-mp-badge--bad", off: " ds-mp-badge--off", plain: "" };
export function MpBadge({ badge }: { badge: Badge }) {
  return <span className={`ds-mp-badge${TONE[badge.tone]}`}>{badge.text}</span>;
}

export function Line({ parts }: { parts: Part[] }) {
  return <p>{parts.map((p, i) => (typeof p === "string" ? p : <strong key={i} className="ds-mp-deadline">{p.deadline}</strong>))}</p>;
}

type Back = "list" | "guide";
const hiddenOf = (o: MemberOrder, back: Back) => ({ orderId: o.id, expectedVersion: String(o.version), back });

export function ReportForm({ o, back, className }: { o: MemberOrder; back: Back; className?: string }) {
  return (
    <MpActionForm action={reportPaymentAction} hidden={hiddenOf(o, back)} className={className}>
      <label>
        메모 <span className="ds-mp-hint">(보내는 분 이름(예: 홍길동), 계좌번호는 적지 마세요. 200자까지)</span>
        <textarea name="memberNote" maxLength={200} />
      </label>
      <button className="ds-button ds-button--primary" type="submit">입금했다고 알리기</button>
    </MpActionForm>
  );
}

function CancelForm({ o, kind, back }: { o: MemberOrder; kind: "direct" | "request"; back: Back }) {
  const why =
    o.paymentStatus === "reported" ? "입금을 알려 주신 뒤라" : o.paymentStatus === "mismatch" ? "돈을 보내신 뒤라" : "입금이 확인된 뒤라";
  return (
    <MpActionForm action={cancelParticipationAction} hidden={hiddenOf(o, back)}>
      {kind === "direct" ? (
        <p>입금 전이라 바로 취소되고, 잡아 둔 수량이 돌아갑니다.</p>
      ) : (
        <>
          <p>{why} 바로 취소되지 않고, 운영자가 확인한 뒤 환불합니다.</p>
          <p>운영자가 취소를 처리해 환불이 접수되면, 이 화면에서 환불 받을 계좌를 적어 주세요.</p>
        </>
      )}
      <label>
        사유 <span className="ds-mp-hint">(적지 않아도 됩니다, 500자까지)</span>
        <textarea name="reason" maxLength={500} />
      </label>
      <button className="ds-button ds-button--secondary" type="submit">{kind === "direct" ? "신청 취소하기" : "취소 요청하기"}</button>
    </MpActionForm>
  );
}

function AccountFields({ o, first, back }: { o: MemberOrder; first: boolean; back: Back }) {
  return (
    <MpActionForm action={refundAccountAction} hidden={hiddenOf(o, back)} className={first ? "ds-mp-form ds-mp-account" : "ds-mp-form"}>
      {first ? <h4 className="ds-mp-account-title">환불 받을 계좌</h4> : null}
      <label>
        은행 이름
        <input type="text" name="bankName" maxLength={40} autoComplete="off" required />
      </label>
      <label>
        계좌번호 <span className="ds-mp-hint">(숫자만 적어 주세요)</span>
        <input type="text" name="accountNumber" inputMode="numeric" maxLength={40} autoComplete="off" required />
      </label>
      <label>
        예금주
        <input type="text" name="holderName" maxLength={40} autoComplete="off" required />
      </label>
      <p className="ds-mp-hint">운영자만 볼 수 있습니다. 송금을 마치면 적어 주신 계좌 글은 지웁니다.</p>
      <button className={first ? "ds-button ds-button--primary" : "ds-button ds-button--secondary"} type="submit">
        {first ? "환불 계좌 저장" : "새 계좌로 저장"}
      </button>
    </MpActionForm>
  );
}

function savedLine(o: MemberOrder) {
  const at = kstDateTime(o.refundAccount?.submittedAt ?? null);
  return `적어 주신 계좌로 보냅니다${at ? `(${at}에 저장)` : ""}.`;
}

export function OrderItem({ o, back = "list" }: { o: MemberOrder; back?: Back }) {
  const v = rowView(o);
  const titleId = `mp-o-${o.id}`;
  const hasActs = v.guide || v.report || v.cancel || v.account || v.reapply;
  return (
    <li className={`ds-mp-order${v.tone === "plain" ? "" : ` ds-mp-order--${v.tone}`}`} aria-labelledby={titleId}>
      <div className="ds-mp-order-head">
        <h3 id={titleId}>{o.bookTitle}</h3>
        <p className="ds-mp-order-meta">{orderMeta(o)}</p>
      </div>
      <p className="ds-mp-state">{v.badges.map((b) => <MpBadge key={b.text} badge={b} />)}</p>
      {v.lines.map((parts, i) => <Line key={i} parts={parts} />)}
      {hasActs ? (
        <div className="ds-mp-acts">
          {v.guide && back === "list" ? (
            <Link className={`ds-button ds-button--${v.guide}`} href={`/me/participations/${o.id}`}>입금 안내 보기</Link>
          ) : null}
          {v.report ? (
            <details className="ds-mp-act">
              <summary>입금했다고 알리기</summary>
              <ReportForm o={o} back={back} />
            </details>
          ) : null}
          {v.cancel ? (
            <details className="ds-mp-act ds-mp-act--danger">
              <summary>{v.cancel === "direct" ? "신청 취소" : "취소 요청"}</summary>
              <CancelForm o={o} kind={v.cancel} back={back} />
            </details>
          ) : null}
          {v.account === "first" ? <AccountFields o={o} first back={back} /> : null}
          {v.account === "edit" ? (
            <>
              <p className="ds-mp-masked">{savedLine(o)}</p>
              <details className="ds-mp-act">
                <summary>계좌 고치기</summary>
                <AccountFields o={o} first={false} back={back} />
              </details>
            </>
          ) : null}
          {v.account === "locked" ? (
            <p className="ds-mp-masked">{savedLine(o)} 송금을 시작해 계좌를 바꿀 수 없습니다. 바꿔야 하면 문의해 주세요.</p>
          ) : null}
          {v.reapply ? <Link className="ds-button ds-button--secondary" href="/books">다시 신청하기</Link> : null}
        </div>
      ) : null}
    </li>
  );
}

export function OrderList({ orders }: { orders: MemberOrder[] }) {
  return (
    <ol className="ds-mp-list">
      {orders.map((o) => <OrderItem key={o.id} o={o} />)}
    </ol>
  );
}
