import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusNotice } from "@/components/status-notice";
import { listCampaigns, searchOrders } from "@/server/participations/admin-service";
import {
  cancelOrderAction, closeShortfallAction, recordLatePaymentAction, refundStepAction, rejectReportAction, reopenRefundAction, verifyPaymentAction,
} from "../../actions";
import { PpActionForm } from "../../_view/action-form";
import { GoalMeter, PpStats } from "../../_view/campaign-view";
import { campaignMeta, campaignStats, ORDER_VIEWS, PAGE_SIZE, parseCampaigns, parseSearch, toOrderView, toPage } from "../../_view/labels";
import { OrderList } from "../../_view/order-list";
import { DoneNotice, OffNotice, participationGate, PpChips, SubMain } from "../../_view/shell";

/**
 * 한 캠페인의 신청·입금(FRONT-ADMIN-PARTICIPATION, Design 시안 orders.html).
 * - 캠페인 이름·목표·마감·현황 7칸: listCampaigns 카드 그대로(서버 숫자).
 * - 목록·칩 숫자: searchOrders(캠페인 + 칩, 최근 신청 순, 50건씩). 칩 숫자는 filter_counts.
 * - 실거래가 꺼져 있으면 둘 다 TRANSACTIONS_DISABLED → 빈 목록과 안내.
 */
export const metadata: Metadata = { title: "신청·입금", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = {
  verify: verifyPaymentAction, rejectReport: rejectReportAction, cancel: cancelOrderAction, refundStep: refundStepAction,
  reopenRefund: reopenRefundAction, recordLatePayment: recordLatePaymentAction,
};

export default async function CampaignOrdersPage({ params, searchParams }: {
  params: Promise<{ campaignId: string }>;
  searchParams: Promise<{ view?: string | string[]; page?: string | string[]; notice?: string | string[] }>;
}) {
  const [{ campaignId }, sp] = await Promise.all([params, searchParams]);
  if (!UUID.test(campaignId)) notFound();
  const base = `/admin/participation/campaigns/${campaignId}`;
  const gate = await participationGate("신청·입금", base, false);
  if ("page" in gate) return gate.page;

  const view = toOrderView(sp.view);
  const page = toPage(sp.page);
  const [campaignsResult, searchResult] = await Promise.all([
    listCampaigns({ actorId: gate.actorId }),
    searchOrders({ actorId: gate.actorId, campaignId, filter: view, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
  ]);
  const campaign = campaignsResult.ok ? parseCampaigns(campaignsResult.detail).campaigns.find((c) => c.id === campaignId) ?? null : null;
  if (campaignsResult.ok && !campaign) notFound();
  const search = searchResult.ok ? parseSearch(searchResult.detail) : null;
  const off = (!campaignsResult.ok && campaignsResult.code === "TRANSACTIONS_DISABLED") || (!searchResult.ok && searchResult.code === "TRANSACTIONS_DISABLED");
  const failure = [campaignsResult, searchResult].find((r) => !r.ok && r.code !== "TRANSACTIONS_DISABLED");

  const href = (v: string, p = 1) => {
    const q = [v !== "todo" ? `view=${v}` : null, p > 1 ? `page=${p}` : null].filter(Boolean).join("&");
    return q ? `${base}?${q}` : base;
  };
  const shownFrom = search && search.orders.length > 0 ? (page - 1) * PAGE_SIZE + 1 : 0;
  const shownTo = search ? (page - 1) * PAGE_SIZE + search.orders.length : 0;

  return (
    <SubMain title="신청·입금">
      <DoneNotice show={sp.notice === "done"} />
      <OffNotice>
        <p>신청·입금·환불 기능은 준비만 되어 있고 꺼져 있습니다. 아래 단추를 눌러도 기록이 바뀌지 않고 &quot;지금은 처리할 수 없습니다. 실거래가 꺼져 있어 기록은 바뀌지 않았습니다.&quot; 안내만 나옵니다.</p>
        <p>켜는 일은 주인님 승인 뒤 따로 합니다.</p>
      </OffNotice>
      {failure && !failure.ok ? (
        <StatusNotice tone="error" title="신청 목록을 불러오지 못했습니다"><p>{failure.message}</p></StatusNotice>
      ) : null}

      <div className="ds-pp-top">
        <div>
          <h2>{campaign ? campaign.bookTitle : "캠페인 신청"}</h2>
          {campaign ? <p>{campaignMeta(campaign)}</p> : null}
        </div>
      </div>
      {campaign ? (
        <>
          <GoalMeter c={campaign} note />
          <PpStats label="신청 현황" items={campaignStats(campaign)} />
        </>
      ) : null}

      <PpChips
        label="신청 거르기"
        items={ORDER_VIEWS.map((v) => ({ href: href(v.key), text: v.label, count: search?.counts?.[v.key] ?? null, current: v.key === view }))}
      />

      <h2 className="ds-visually-hidden">신청 목록</h2>
      <OrderList orders={search?.orders ?? []} campaignId={campaignId} view={view} actions={ACTIONS}
        emptyText={off ? "실거래가 꺼져 있어 보일 신청이 없습니다." : "이 거르기에 해당하는 신청이 없습니다."} />
      {search && (page > 1 || search.hasMore) ? (
        <nav className="ds-pp-pages" aria-label="신청 목록 쪽">
          <p>{shownFrom}~{shownTo}번째 / 모두 {search.total.toLocaleString("ko-KR")}건</p>
          {page > 1 ? <Link className="ds-text-link" href={href(view, page - 1)}>이전 {PAGE_SIZE}건</Link> : null}
          {search.hasMore ? <Link className="ds-text-link" href={href(view, page + 1)}>다음 {PAGE_SIZE}건</Link> : null}
        </nav>
      ) : null}

      {campaign?.shortfallCandidate ? (
        <section className="ds-pp-shortfall" aria-labelledby="pp-shortfall">
          <h2 id="pp-shortfall">목표 미달 전액 환불</h2>
          <p>모집이 끝났는데 입금 확인 수량이 목표보다 적습니다. 이 단추로 캠페인을 정리합니다.</p>
          <ul>
            <li>캠페인 모집이 &quot;취소&quot;로 바뀝니다.</li>
            <li>입금 전 신청은 취소되고, 입금한 분의 신청은 취소와 함께 전액 환불이 접수됩니다.</li>
            <li>&quot;입금했다고 알림&quot; 신청이 하나라도 남아 있으면 아무것도 바꾸지 않고 멈춥니다. 먼저 확인하거나 반려해 주세요.</li>
            <li>여러 번 눌러도 이미 바뀐 것은 다시 바뀌지 않습니다.</li>
          </ul>
          <details className="ds-pp-act ds-pp-act--danger"><summary>미달 전액 환불 열기</summary>
            <PpActionForm action={closeShortfallAction} hidden={{ campaignId, view }}>
              <label>사유 <span className="ds-pp-hint">(1~1000자, 회원 알림에 쓰입니다)</span><textarea name="reason" maxLength={1000} required /></label>
              {(campaign.counts.payment_reported ?? 0) > 0 ? <p>확인 요청 {campaign.counts.payment_reported}건이 남아 있습니다. 먼저 처리해야 실행됩니다.</p> : null}
              <button className="ds-button ds-button--secondary" type="submit">미달 전액 환불 실행</button>
            </PpActionForm>
          </details>
        </section>
      ) : campaign ? (
        <p className="ds-muted">모집이 끝나고 입금 확인 수량이 목표에 못 미치면 여기에 &quot;목표 미달 전액 환불&quot;이 나옵니다.</p>
      ) : null}
    </SubMain>
  );
}
