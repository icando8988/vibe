import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { listOutbox, listResendHolds } from "@/server/notifications/outbox-service";
import { NOT_DELIVERED_ACK } from "@/server/notifications/outbox-core";
import { cancelOutboxItemAction, resolveResendHoldAction, retryOutboxItemAction } from "../actions";
import { PpActionForm } from "../_view/action-form";
import { holdCauseText, kst, OUTBOX_VIEWS, parseOutbox, parseResendHolds, toOutboxView, type OutboxItem, type ResendHoldItem } from "../_view/labels";
import { DoneNotice, OffNotice, participationGate, PpBadge, PpChips, SubMain } from "../_view/shell";

/**
 * 알림 대기열(FRONT-ADMIN-PARTICIPATION, Design 시안 outbox.html). listOutbox·cancelOutboxItem·retryOutboxItem을 쓴다.
 * 실제 발송은 없다(NOTIFICATION_SENDING_ENABLED = false). 다시 보내기는 실패 알림을 '보낼 차례'로 되돌리기만 한다(3번까지, 서버 검사).
 * 12-12 전송 확인 대기(Resend R3, Codex-master msg_e1a6e4cfac27): 발송 결과를 확인하지 못해 멈춘(보류) 알림은 listResendHolds로 따로 읽고,
 *   '전송 확인 필요' 보기에서 받음 확인(닫기) 또는 받지 못함 확인(새로 보낼 차례, 확인 표시 필수)만 고른다. 일반 목록의 보류 알림에는
 *   일반 다시 보내기·취소 상자를 두지 않는다(일반 다시 보내기로는 나가지 않으므로 헷갈리지 않게).
 * 12-12 보완(msg_12900edc6ca9): 보류 판정은 일반 목록 항목의 서버 표식(resend_hold_at)이 기준이다. 보류 목록에서 받은 id는 보탬일 뿐이고,
 *   표식을 알 수 없는 실패·보낼 차례 알림은 일반 다시 보내기·취소를 숨긴다(보류 목록 읽기 실패·옛 응답에서 보류 알림에 단추가 뜨던 결함).
 *   오래 열린 페이지에서 누른 경우는 서버가 거절하고 그 문장을 그대로 보인다.
 */
export const metadata: Metadata = { title: "알림 대기열", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const STATUS_BADGE: Record<string, { text: string; tone: "todo" | "ok" | "bad" | "off" }> = {
  pending: { text: "보낼 차례", tone: "todo" },
  failed: { text: "실패", tone: "bad" },
  sent: { text: "보냄", tone: "ok" },
  cancelled: { text: "취소함", tone: "off" },
};
const HOLD_BADGE = { text: "전송 확인 필요", tone: "bad" as const };
const HOLD_HREF = "/admin/participation/outbox?status=hold";

const audienceBadge = (a: "admins" | "member") => (a === "admins" ? { text: "관리자 전체", tone: "todo" as const } : { text: "회원", tone: "plain" as const });
const relatedLink = (campaignId: string | null, orderId: string | null) =>
  campaignId ? { href: `/admin/participation/campaigns/${campaignId}`, text: orderId ? "신청 보기" : "캠페인 보기" } : null;

type RowHold = "held" | "clear" | "unknown";
const ACTIONABLE = new Set(["failed", "pending"]);

function OutboxRow({ item, hold }: { item: OutboxItem; hold: RowHold }) {
  const held = hold === "held";
  const unknown = hold === "unknown" && ACTIONABLE.has(item.status);
  const when = kst(item.createdAt);
  const status = STATUS_BADGE[item.status] ?? { text: item.status, tone: "off" as const };
  const link = relatedLink(item.campaignId, item.orderId);
  return (
    <li className="ds-pp-msg">
      <div className="ds-pp-msg-head">
        <PpBadge badge={audienceBadge(item.audience)} />
        <PpBadge badge={status} />
        {held ? <PpBadge badge={HOLD_BADGE} /> : null}
        <strong>{item.kindLabel}</strong>
      </div>
      {item.audience === "member" && item.recipientName ? <p>받는 분 {item.recipientName}</p> : null}
      {item.cancelReason ? <p className="ds-pp-note">취소 사유: {item.cancelReason}</p> : null}
      {unknown ? <p className="ds-pp-note">전송 확인이 필요한 알림인지 확인하지 못해 다시 보내기·취소를 잠시 감췄습니다. 잠시 뒤 다시 열어 주세요.</p> : null}
      <p className="ds-pp-when">{when ? `${when} · ` : ""}알림 번호 {item.seq ?? "-"}</p>
      <div className="ds-pp-acts">
        {link ? <Link className="ds-text-link" href={link.href}>{link.text}</Link> : null}
        {held ? (
          <Link className="ds-text-link" href={`${HOLD_HREF}#hold-${item.id}`}>전송 확인 필요 목록에서 처리</Link>
        ) : unknown ? null : item.status === "failed" ? (
          <details className="ds-pp-act ds-pp-act--main"><summary>다시 보내기</summary>
            <PpActionForm action={retryOutboxItemAction} hidden={{ id: item.id }}>
              <label>사유 <span className="ds-pp-hint">(1~500자)</span><textarea name="reason" maxLength={500} required /></label>
              <p>&quot;보낼 차례&quot;로 되돌립니다. 한 알림은 3번까지 되돌릴 수 있습니다. 지금은 실제 발송이 꺼져 있어 쌓이기만 합니다.</p>
              <button className="ds-button ds-button--primary" type="submit">보낼 차례로 되돌리기</button>
            </PpActionForm>
          </details>
        ) : item.status === "pending" ? (
          <details className="ds-pp-act ds-pp-act--danger"><summary>알림 취소</summary>
            <PpActionForm action={cancelOutboxItemAction} hidden={{ id: item.id }}>
              <label>취소 사유 <span className="ds-pp-hint">(1~500자)</span><textarea name="reason" maxLength={500} required /></label>
              <p>취소한 알림은 다시 살릴 수 없습니다.</p>
              <button className="ds-button ds-button--secondary" type="submit">알림 취소</button>
            </PpActionForm>
          </details>
        ) : null}
      </div>
    </li>
  );
}

/** 전송 확인 대기 한 줄: 원인·처음 보낸 시각·멈춘 시각, 처리 두 갈래(받음 확인 → 닫기 / 받지 못함 확인 → 새로 보낼 차례). */
function HoldRow({ item }: { item: ResendHoldItem }) {
  const first = kst(item.firstSentAt);
  const held = kst(item.holdAt);
  const link = relatedLink(item.campaignId, item.orderId);
  return (
    <li className="ds-pp-msg" id={`hold-${item.id}`}>
      <div className="ds-pp-msg-head">
        <PpBadge badge={audienceBadge(item.audience)} />
        <PpBadge badge={HOLD_BADGE} />
        <strong>{item.kindLabel}</strong>
      </div>
      <p>보류 원인: {holdCauseText(item.lastError)}</p>
      <p className="ds-pp-when">
        처음 보낸 시각 {first ?? "기록 없음"} · 멈춘 시각 {held ?? "기록 없음"}{item.attempts !== null ? ` · 보낸 횟수 ${item.attempts}번` : ""}
      </p>
      <div className="ds-pp-acts">
        {link ? <Link className="ds-text-link" href={link.href}>{link.text}</Link> : null}
        <details className="ds-pp-act ds-pp-act--main"><summary>받은 것 확인 → 알림 닫기</summary>
          <PpActionForm action={resolveResendHoldAction} hidden={{ id: item.id, decision: "delivered" }}>
            <label>확인 내용 <span className="ds-pp-hint">(1~500자, 누구에게 어떻게 확인했는지)</span><textarea name="reason" maxLength={500} required /></label>
            <p>받는 분이 메일을 받은 것을 확인했으면 이 알림을 닫습니다. 다시 보내지 않습니다.</p>
            <button className="ds-button ds-button--primary" type="submit">도착 확인, 알림 닫기</button>
          </PpActionForm>
        </details>
        <details className="ds-pp-act ds-pp-act--danger"><summary>받지 못함 확인 → 다시 보낼 차례</summary>
          <PpActionForm action={resolveResendHoldAction} hidden={{ id: item.id, decision: "resend" }}>
            <label>확인 내용 <span className="ds-pp-hint">(1~500자, 누구에게 어떻게 확인했는지)</span><textarea name="reason" maxLength={500} required /></label>
            <label className="ds-pp-check ds-pp-check--wrap"><input type="checkbox" name="ack" value={NOT_DELIVERED_ACK} required /> <span>받는 분에게 직접 확인했고, 메일을 받지 못했습니다</span></label>
            <p>새 발송 번호로 한 번 더 보낼 차례에 넣습니다. 실제로 받은 메일이 있었다면 같은 메일이 두 번 갈 수 있으니 꼭 확인한 뒤에 누르세요.</p>
            <button className="ds-button ds-button--secondary" type="submit">다시 보낼 차례로 넣기</button>
          </PpActionForm>
        </details>
      </div>
    </li>
  );
}

export default async function OutboxPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; notice?: string | string[] }> }) {
  const sp = await searchParams;
  const gate = await participationGate("알림 대기열", "/admin/participation/outbox", false);
  if ("page" in gate) return gate.page;

  const view = toOutboxView(sp.status);
  const holdView = view === "hold";
  // 보류 보기에서도 칩 숫자(서버 counts)를 위해 목록을 한 줄만 읽는다.
  const [result, holdsResult] = await Promise.all([
    listOutbox({ actorId: gate.actorId, status: holdView ? "failed" : view === "all" ? null : view, limit: holdView ? 1 : 200 }),
    listResendHolds({ actorId: gate.actorId }),
  ]);
  const off = !result.ok && result.code === "TRANSACTIONS_DISABLED";
  const { items, counts, holdCount } = parseOutbox(result.ok ? result.detail : null);
  const holds = holdsResult.ok ? parseResendHolds(holdsResult.detail) : [];
  const heldIds = new Set(holds.map((h) => h.id));
  const holdsFailed = !holdsResult.ok && holdsResult.code !== "TRANSACTIONS_DISABLED";
  // 서버 표식이 기준. 보류 목록에 있는 id는 표식이 늦어도 보류로 본다(어느 쪽이든 보류면 보류).
  const rowHold = (it: OutboxItem): RowHold => (it.hold === "held" || heldIds.has(it.id) ? "held" : it.hold);
  // 보류 건수: 서버 counts.resend_hold가 기준, 없으면 보류 목록 길이(읽었을 때만), 둘 다 없으면 모름.
  const holdTotal = holdCount ?? (holdsResult.ok ? holds.length : null);
  const anyHeldRow = items.some((it) => rowHold(it) === "held");
  const hasHolds = (holdTotal ?? 0) > 0 || anyHeldRow;
  const label = OUTBOX_VIEWS.find((v) => v.key === view)!.label;
  const views = OUTBOX_VIEWS.filter((v) => v.key !== "hold" || hasHolds || holdView);

  return (
    <SubMain title="알림 대기열">
      <DoneNotice show={sp.notice === "done"} />
      <OffNotice title="알림은 아직 실제로 보내지 않습니다">
        <p>신청·입금·환불 상태가 바뀌면 보낼 알림이 여기에 쌓이기만 합니다. 메일 발송은 발송 주소가 정해진 뒤 따로 켭니다.</p>
        <p>잘못 쌓인 알림은 &quot;보낼 차례&quot;일 때 취소할 수 있습니다.</p>
      </OffNotice>
      {off ? (
        <StatusNotice tone="warning" title="지금은 대기열을 불러오지 않습니다"><p>실거래가 꺼져 있어 쌓인 알림이 없습니다.</p></StatusNotice>
      ) : !result.ok ? (
        <StatusNotice tone="error" title="알림 대기열을 불러오지 못했습니다"><p>{result.message}</p></StatusNotice>
      ) : null}
      {holdsFailed ? (
        <StatusNotice tone="error" title="전송 확인이 필요한 알림을 불러오지 못했습니다">
          <p>{holdsResult.message} 발송 결과를 확인하지 못해 멈춘 알림은 일반 다시 보내기로는 나가지 않습니다. 잠시 뒤 다시 열어 주세요.</p>
        </StatusNotice>
      ) : hasHolds && !holdView ? (
        <StatusNotice tone="warning" title={holdTotal ? `전송 확인이 필요한 알림 ${holdTotal}건` : "전송 확인이 필요한 알림이 있습니다"}>
          <p>발송 결과를 확인하지 못해 멈춘 알림입니다. 받는 분에게 도착 여부를 확인한 뒤 처리해 주세요. 일반 다시 보내기로는 나가지 않습니다.</p>
          <p><Link className="ds-text-link" href={HOLD_HREF}>전송 확인 필요 알림 보기</Link></p>
        </StatusNotice>
      ) : null}

      <PpChips
        label="알림 상태"
        items={views.map((v) => ({
          href: v.key === "pending" ? "/admin/participation/outbox" : `/admin/participation/outbox?status=${v.key}`,
          text: v.label,
          count: v.key === "hold" ? holdTotal : result.ok ? counts[v.key] ?? 0 : null,
          current: v.key === view,
        }))}
      />

      <h2 className="ds-visually-hidden">{label} 알림</h2>
      {holdView ? (
        holds.length === 0 ? (
          <p className="ds-muted">{holdsResult.ok ? "전송 확인이 필요한 알림이 없습니다." : "전송 확인이 필요한 알림을 보여 드릴 수 없습니다."}</p>
        ) : (
          <>
            <p className="ds-muted">처음 보낸 지 오래되어 발송 결과를 알 수 없는 알림입니다. 받는 분에게 직접 확인한 뒤 둘 중 하나를 고르세요. 실제 발송은 메일 발송이 켜져 있을 때만 나갑니다.</p>
            <ul className="ds-pp-outbox">{holds.map((it) => <HoldRow key={it.id} item={it} />)}</ul>
          </>
        )
      ) : items.length === 0 ? (
        <p className="ds-muted">{label} 알림이 없습니다.</p>
      ) : (
        <ul className="ds-pp-outbox">{items.map((it) => <OutboxRow key={it.id} item={it} hold={rowHold(it)} />)}</ul>
      )}
    </SubMain>
  );
}
