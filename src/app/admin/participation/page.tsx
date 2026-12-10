import type { Metadata } from "next";
import Link from "next/link";
import { PageMain } from "@/app/_components/page-main";
import { StatusNotice } from "@/components/status-notice";
import { listCampaigns } from "@/server/participations/admin-service";
import { CampaignCard, PpStats } from "./_view/campaign-view";
import { homeStats, parseCampaigns } from "./_view/labels";
import { liveState, OffNotice, PARTICIPATION_BAND, participationGate } from "./_view/shell";

/**
 * 참여·입금 첫 화면(FRONT-ADMIN-PARTICIPATION, Design 시안 campaigns.html).
 * listCampaigns 한 번으로 '오늘 처리할 일' 숫자(totals)와 캠페인 카드(마감 가까운 순, 서버 순서 그대로)를 그린다. 숫자는 화면에서 세지 않는다.
 * 실거래가 꺼져 있으면 TRANSACTIONS_DISABLED → 숫자·카드 없이 안내만.
 */
export const metadata: Metadata = { title: "참여·입금 관리", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "참여·입금 관리";

export default async function AdminParticipationPage() {
  const gate = await participationGate(TITLE, "/admin/participation", true);
  if ("page" in gate) return gate.page;

  const [result, state] = await Promise.all([listCampaigns({ actorId: gate.actorId }), liveState(gate.actorId)]);
  const off = !result.ok && result.code === "TRANSACTIONS_DISABLED";
  const data = result.ok ? parseCampaigns(result.detail) : null;

  return (
    <PageMain title={TITLE} band={PARTICIPATION_BAND}>
      {/* FRONT-ADMIN-KEEPALL: 첫 화면 본문도 하위 화면과 같이 낱말 단위 줄바꿈(ds-pp-page) */}
      <div className="ds-pp-page">
        {state.live ? null : (
          <OffNotice>
            <p>신청·입금·환불 기능은 준비만 되어 있고 꺼져 있습니다. 회원도 아직 신청할 수 없습니다.</p>
            <p>켜는 일은 주인님 승인 뒤 따로 합니다. 그 전까지 이 화면의 숫자는 비어 있습니다.</p>
            <p>{state.text}</p>
          </OffNotice>
        )}
        {!result.ok && !off ? (
          <StatusNotice tone="error" title="캠페인 목록을 불러오지 못했습니다"><p>{result.message}</p></StatusNotice>
        ) : null}

        {data ? <PpStats label="오늘 처리할 일" items={homeStats(data)} /> : null}

        <div className="ds-pp-top">
          <div><h2>캠페인</h2><p>마감이 가까운 캠페인부터 보입니다.</p></div>
          <Link className="ds-text-link" href={data && data.notificationsFailed > 0 ? "/admin/participation/outbox?status=failed" : "/admin/participation/outbox"}>
            {data && data.notificationsFailed > 0 ? `실패한 알림 ${data.notificationsFailed}건 보기` : "알림 대기열 보기"}
          </Link>
          <Link className="ds-text-link" href="/admin/participation/settings">입금 계좌와 실거래 스위치</Link>
        </div>
        {data && data.campaigns.length > 0 ? (
          <ul className="ds-pp-campaigns">{data.campaigns.map((c) => <CampaignCard key={c.id} c={c} />)}</ul>
        ) : (
          <p className="ds-muted">{off ? "실거래가 꺼져 있어 보일 캠페인이 없습니다." : data ? "직접 판매 캠페인이 아직 없습니다." : "캠페인을 보여 줄 수 없습니다."}</p>
        )}
      </div>
    </PageMain>
  );
}
