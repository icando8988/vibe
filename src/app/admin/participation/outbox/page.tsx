import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { listOutbox } from "@/server/notifications/outbox-service";
import { cancelOutboxItemAction, retryOutboxItemAction } from "../actions";
import { PpActionForm } from "../_view/action-form";
import { kst, OUTBOX_VIEWS, parseOutbox, toOutboxView, type OutboxItem } from "../_view/labels";
import { DoneNotice, OffNotice, participationGate, PpBadge, PpChips, SubMain } from "../_view/shell";

/**
 * 알림 대기열(FRONT-ADMIN-PARTICIPATION, Design 시안 outbox.html). listOutbox·cancelOutboxItem·retryOutboxItem을 쓴다.
 * 실제 발송은 없다(NOTIFICATION_SENDING_ENABLED = false). 다시 보내기는 실패 알림을 '보낼 차례'로 되돌리기만 한다(3번까지, 서버 검사).
 */
export const metadata: Metadata = { title: "알림 대기열", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const STATUS_BADGE: Record<string, { text: string; tone: "todo" | "ok" | "bad" | "off" }> = {
  pending: { text: "보낼 차례", tone: "todo" },
  failed: { text: "실패", tone: "bad" },
  sent: { text: "보냄", tone: "ok" },
  cancelled: { text: "취소함", tone: "off" },
};

function OutboxRow({ item }: { item: OutboxItem }) {
  const when = kst(item.createdAt);
  const status = STATUS_BADGE[item.status] ?? { text: item.status, tone: "off" as const };
  const link = item.campaignId
    ? { href: `/admin/participation/campaigns/${item.campaignId}`, text: item.orderId ? "신청 보기" : "캠페인 보기" }
    : null;
  return (
    <li className="ds-pp-msg">
      <div className="ds-pp-msg-head">
        <PpBadge badge={item.audience === "admins" ? { text: "관리자 전체", tone: "todo" } : { text: "회원", tone: "plain" }} />
        <PpBadge badge={status} />
        <strong>{item.kindLabel}</strong>
      </div>
      {item.audience === "member" && item.recipientName ? <p>받는 분 {item.recipientName}</p> : null}
      {item.cancelReason ? <p className="ds-pp-note">취소 사유: {item.cancelReason}</p> : null}
      <p className="ds-pp-when">{when ? `${when} · ` : ""}알림 번호 {item.seq ?? "-"}</p>
      <div className="ds-pp-acts">
        {link ? <Link className="ds-text-link" href={link.href}>{link.text}</Link> : null}
        {item.status === "failed" ? (
          <details className="ds-pp-act ds-pp-act--main"><summary>다시 보내기</summary>
            <PpActionForm action={retryOutboxItemAction} hidden={{ id: item.id }}>
              <label>사유 <span className="ds-pp-hint">(1~500자)</span><textarea name="reason" maxLength={500} required /></label>
              <p>&quot;보낼 차례&quot;로 되돌립니다. 한 알림은 3번까지 되돌릴 수 있습니다. 지금은 실제 발송이 꺼져 있어 쌓이기만 합니다.</p>
              <button className="ds-button ds-button--primary" type="submit">보낼 차례로 되돌리기</button>
            </PpActionForm>
          </details>
        ) : null}
        {item.status === "pending" ? (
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

export default async function OutboxPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; notice?: string | string[] }> }) {
  const sp = await searchParams;
  const gate = await participationGate("알림 대기열", "/admin/participation/outbox", false);
  if ("page" in gate) return gate.page;

  const view = toOutboxView(sp.status);
  const result = await listOutbox({ actorId: gate.actorId, status: view === "all" ? null : view, limit: 200 });
  const off = !result.ok && result.code === "TRANSACTIONS_DISABLED";
  const { items, counts } = parseOutbox(result.ok ? result.detail : null);
  const label = OUTBOX_VIEWS.find((v) => v.key === view)!.label;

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

      <PpChips
        label="알림 상태"
        items={OUTBOX_VIEWS.map((v) => ({
          href: v.key === "pending" ? "/admin/participation/outbox" : `/admin/participation/outbox?status=${v.key}`,
          text: v.label,
          count: result.ok ? counts[v.key] ?? 0 : null,
          current: v.key === view,
        }))}
      />

      <h2 className="ds-visually-hidden">{label} 알림</h2>
      {items.length === 0 ? (
        <p className="ds-muted">{label} 알림이 없습니다.</p>
      ) : (
        <ul className="ds-pp-outbox">{items.map((it) => <OutboxRow key={it.id} item={it} />)}</ul>
      )}
    </SubMain>
  );
}
