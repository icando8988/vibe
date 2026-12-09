import type { ReactNode } from "react";
import { PpActionForm } from "./action-form";
import type { PpAction, RefundAccountAction } from "./form-state";
import { fulfillmentText, kst, moneyLine, orderActions, orderBadges, refundAccountStage, won, type AdminOrder } from "./labels";
import { RefundAccountView } from "./refund-account";
import { PpBadge } from "./shell";

export interface OrderActionSet {
  verify: PpAction;
  rejectReport: PpAction;
  cancel: PpAction;
  refundStep: PpAction;
  reopenRefund: PpAction;
  recordLatePayment: PpAction;
  /** ADMIN-R3 환불 계좌 보기 */
  refundAccount: RefundAccountAction;
}

const HINT = (t: string) => <span className="ds-pp-hint">({t})</span>;

/** 처리 상자 하나(details). 누르면 그 줄 아래로 펼친다. kind: main(남색)·danger(빨강)·plain */
function Act({ label, kind = "plain", children }: { label: string; kind?: "main" | "danger" | "plain"; children: ReactNode }) {
  const cls = kind === "main" ? "ds-pp-act ds-pp-act--main" : kind === "danger" ? "ds-pp-act ds-pp-act--danger" : "ds-pp-act";
  return <details className={cls}><summary>{label}</summary>{children}</details>;
}

function OrderRow({ o, campaignId, view, actions }: { o: AdminOrder; campaignId: string; view: string; actions: OrderActionSet }) {
  const can = orderActions(o);
  const money = moneyLine(o);
  const hidden = { campaignId, view, orderId: o.id, expectedVersion: String(o.version) };
  const created = kst(o.createdAt);
  const expires = kst(o.expiresAt);
  const paid = o.receivedKrw > 0;
  return (
    <li className="ds-pp-order">
      <div className="ds-pp-who"><strong>{o.displayName ?? "이름 없음"}</strong>{created ? <span>신청 {created}</span> : null}</div>
      <div className="ds-pp-money">
        <p><b>{o.quantity.toLocaleString("ko-KR")}개 · {won(o.totalKrw)}</b></p>
        <p>{money.text}{money.diff ? <> <span className="ds-pp-diff">{money.diff}</span></> : null}</p>
      </div>
      <div className="ds-pp-states">{orderBadges(o).map((b) => <PpBadge key={b.text} badge={b} />)}</div>
      <p className="ds-pp-when">배송 {fulfillmentText(o.fulfillmentStatus)}</p>
      {o.memberNote ? <p className="ds-pp-note">회원 메모: {o.memberNote}</p> : null}
      {expires && o.orderStatus === "active" && o.paymentStatus !== "verified" ? <p className="ds-pp-when">입금 기한 {expires}</p> : null}
      <div className="ds-pp-acts">
        {can.verify ? (
          <Act label={can.verify} kind="main">
            <PpActionForm action={actions.verify} hidden={hidden}>
              <label>{o.paymentStatus === "mismatch" ? "이번에 받은 금액(원)" : "받은 금액(원)"} {HINT("1원 이상")}<input name="receivedKrw" type="text" inputMode="numeric" autoComplete="off" required /></label>
              <label>대사 참조 {HINT("통장 대조 메모 번호, 100자까지, 계좌번호는 쓰지 않음")}<input name="reconciliationRef" type="text" maxLength={100} autoComplete="off" /></label>
              {o.orderStatus === "cancelled" || o.orderStatus === "expired"
                ? <p>닫힌 신청이라 &quot;금액 다름&quot;으로만 기록됩니다. 기록한 뒤 &quot;늦게 온 돈 환불 접수&quot;로 돌려줍니다.</p>
                : <p>받은 돈은 기록한 입금을 모두 더해 셉니다. 합계가 {won(o.totalKrw)}과 같으면 &quot;입금 확인&quot;, 다르면 &quot;금액 다름&quot;이 됩니다.</p>}
              <p>들어온 돈이 없으면 기록하지 마세요.{can.rejectReport ? " \"입금 내역 없음\"으로 처리합니다." : ""}</p>
              <button className="ds-button ds-button--primary" type="submit">입금 기록</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.rejectReport ? (
          <Act label="입금 내역 없음">
            <PpActionForm action={actions.rejectReport} hidden={hidden}>
              <label>사유 {HINT("1~500자, 운영 기록에만 남고 회원에게 보이지 않음")}<textarea name="reason" maxLength={500} required /></label>
              <label>회원에게 보일 문장 {HINT("비워도 됨, 300자까지, 회원의 내 참여 화면에 운영자 안내로 보임, 계좌번호는 쓰지 않음")}<textarea name="memberMessage" maxLength={300} /></label>
              <p>진행 중 신청은 &quot;입금 전&quot;으로 돌아갑니다. 취소 요청 중이면 바로 취소됩니다.</p>
              <button className="ds-button ds-button--secondary" type="submit">입금 내역 없음 기록</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.cancel ? (
          <Act label={can.cancel} kind={o.orderStatus === "cancellation_requested" ? "main" : "danger"}>
            <PpActionForm action={actions.cancel} hidden={hidden}>
              <label>{o.orderStatus === "cancellation_requested" ? "처리 메모" : "취소 사유"} {HINT("1~1000자")}<textarea name="reason" maxLength={1000} required /></label>
              <p>{paid ? `받은 ${won(o.receivedKrw)} 환불이 접수되고 수량이 돌아갑니다.` : "입금 전이라 수량이 바로 돌아갑니다. 환불할 돈은 없습니다."}</p>
              <button className="ds-button ds-button--secondary" type="submit">{can.cancel}</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.lateRefund ? (
          <Act label="늦게 온 돈 환불 접수" kind="main">
            <PpActionForm action={actions.cancel} hidden={hidden}>
              <label>사유 {HINT("1~1000자")}<textarea name="reason" maxLength={1000} required /></label>
              <p>닫힌 신청에 기록된 받은 돈 {won(o.receivedKrw)} 전액의 환불이 접수됩니다. 신청 상태는 그대로입니다.</p>
              <button className="ds-button ds-button--primary" type="submit">환불 접수</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.refundStart ? (
          <Act label="환불 진행 시작" kind="main">
            <PpActionForm action={actions.refundStep} hidden={{ ...hidden, step: "start" }}>
              <label>메모 {HINT("1000자까지, 비워도 됨")}<textarea name="note" maxLength={1000} /></label>
              <p>&quot;환불 진행 중&quot;으로 바뀝니다. 실제 송금은 통장에서 따로 합니다.</p>
              <button className="ds-button ds-button--primary" type="submit">진행 시작</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.refundComplete ? (
          <Act label="환불 끝 기록" kind="main">
            <PpActionForm action={actions.refundStep} hidden={{ ...hidden, step: "complete" }}>
              <label>지급 참조 {HINT("꼭 적기, 송금 메모 번호 100자까지, 계좌번호는 쓰지 않음")}<input name="payoutRef" type="text" maxLength={100} autoComplete="off" required /></label>
              <label>메모 {HINT("1000자까지")}<textarea name="note" maxLength={1000} /></label>
              <button className="ds-button ds-button--primary" type="submit">환불 끝</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.refundReject ? (
          <Act label="환불 반려" kind="danger">
            <PpActionForm action={actions.refundStep} hidden={{ ...hidden, step: "reject" }}>
              <label>반려 사유 {HINT("1~1000자, 회원에게 알림으로 갑니다")}<textarea name="note" maxLength={1000} required /></label>
              <button className="ds-button ds-button--secondary" type="submit">환불 반려</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.reopenRefund ? (
          <Act label="반려 취소하고 다시 접수" kind="main">
            <PpActionForm action={actions.reopenRefund} hidden={hidden}>
              <label>사유 {HINT("1~1000자")}<textarea name="reason" maxLength={1000} required /></label>
              <p>반려된 환불을 새로 접수합니다. 남은 돌려줄 돈은 {won(o.refundableKrw)}입니다. 반려 하나마다 한 번만 다시 접수할 수 있습니다.</p>
              <button className="ds-button ds-button--primary" type="submit">다시 접수</button>
            </PpActionForm>
          </Act>
        ) : null}
        {can.latePayment ? (
          <Act label="환불 뒤 늦게 온 돈 기록">
            <PpActionForm action={actions.recordLatePayment} hidden={hidden}>
              <label>늦게 온 금액(원) {HINT("1원 이상")}<input name="receivedKrw" type="text" inputMode="numeric" autoComplete="off" required /></label>
              <label>대사 참조 {HINT("100자까지, 계좌번호는 쓰지 않음")}<input name="reconciliationRef" type="text" maxLength={100} autoComplete="off" /></label>
              <label>사유 {HINT("1~1000자")}<textarea name="reason" maxLength={1000} required /></label>
              <p>&quot;금액 다름&quot; 입금 기록과 같은 금액의 환불 접수가 함께 생깁니다.</p>
              <button className="ds-button ds-button--secondary" type="submit">늦게 온 돈 기록</button>
            </PpActionForm>
          </Act>
        ) : null}
      </div>
      {refundAccountStage(o) ? (
        o.refundAccountSubmitted === false ? (
          <p className="ds-pp-hint">회원이 아직 환불 계좌를 적지 않았습니다. 회원의 내 참여 화면에 계좌를 적는 칸이 보입니다.</p>
        ) : (
          <div className="ds-pp-acts">
            <Act label="환불 계좌">
              <RefundAccountView action={actions.refundAccount} hidden={{ orderId: o.id }} />
            </Act>
          </div>
        )
      ) : null}
      {can.cancelBlocked ? <p className="ds-pp-hint">{can.cancelBlocked}</p> : null}
    </li>
  );
}

export function OrderList({ orders, campaignId, view, actions, emptyText }: { orders: AdminOrder[]; campaignId: string; view: string; actions: OrderActionSet; emptyText: string }) {
  if (orders.length === 0) return <p className="ds-muted">{emptyText}</p>;
  return (
    <ul className="ds-pp-orders">
      {orders.map((o) => <OrderRow key={o.id} o={o} campaignId={campaignId} view={view} actions={actions} />)}
    </ul>
  );
}
