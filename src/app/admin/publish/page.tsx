import type { Metadata } from "next";
import Link from "next/link";
import { PageMain } from "@/app/_components/page-main";
import { StatusNotice } from "@/components/status-notice";
import { listItems, overallStatus, type HubListRow } from "@/server/publish-hub/service";
import type { HubTargetStatus } from "@/server/publish-hub/transform";
import { handsNeeded, longWhen, NOT_PICKED, overallBadge, PLATFORM_NAME, PLATFORM_ORDER, SETTINGS_HREF, statusBadge } from "./_view/labels";
import { DoneNotice, PhBadge, PUBLISH_BAND, publishGate } from "./_view/shell";

/**
 * 발행 첫 화면(FRONT-PUBLISH-HUB, Design 시안 list.html). listItems 한 번으로 원문마다 플랫폼 5칸 상태 딱지와 원문 전체 상태(overallStatus)를 그린다.
 * 보관한 원문은 숨긴다. 사람 손이 필요한 줄(네이버에서 발행, 확인 필요, 실패) 수는 서버 줄 상태로만 센다.
 */
export const metadata: Metadata = { title: "여러 곳 발행", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "여러 곳 발행";

function ItemCard({ row }: { row: HubListRow }) {
  const overall = overallStatus(row.targets.map((t) => t.status as HubTargetStatus));
  return (
    <li className="ds-ph-item">
      <div className="ds-ph-item-head">
        <h3><Link href={`/admin/publish/${row.id}`}>{row.title || "(제목 없음)"}</Link></h3>
        <p>{longWhen(row.createdAt)} 만듦</p>
      </div>
      <ul className="ds-ph-chips">
        {PLATFORM_ORDER.map((p) => {
          const t = row.targets.find((x) => x.platform === p);
          return (
            <li key={p} className="ds-ph-chip">
              <b>{PLATFORM_NAME[p]}</b>
              <PhBadge badge={t ? statusBadge(t, "list") : NOT_PICKED} />
            </li>
          );
        })}
      </ul>
      <p className="ds-pp-when">{overallBadge(overall).text}</p>
    </li>
  );
}

export default async function AdminPublishPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await publishGate(TITLE, "/admin/publish", true);
  if ("page" in gate) return gate.page;
  const sp = await searchParams;
  const notice = typeof sp.notice === "string" ? sp.notice : undefined;

  const result = await listItems({ actorId: gate.actorId, limit: 200 });
  const rows = result.ok ? result.data : [];
  const hands = handsNeeded(rows);

  return (
    <PageMain title={TITLE} band={PUBLISH_BAND}>
      <div className="ds-pp-page ds-ph-root">
        <DoneNotice code={notice} />
        <div className="ds-ph-top">
          <p>{result.ok ? `원문 ${rows.length}건 · 보관한 원문은 숨김` : "원문을 불러오지 못했습니다"}</p>
          <Link className="ds-text-link" href={SETTINGS_HREF}>연결 설정</Link>
          <Link className="ds-button ds-button--primary" href="/admin/publish/new">새 원문 쓰기</Link>
        </div>
        {!result.ok ? <StatusNotice tone="error" title="원문 목록을 불러오지 못했습니다"><p>{result.message}</p></StatusNotice> : null}
        {hands ? (
          <div className="ds-notice ds-notice--warning">
            <strong className="ds-notice-title">사람 손이 필요한 줄 {hands.total}개</strong>
            <p>{hands.text}</p>
          </div>
        ) : null}
        <section className="ds-ph-section" aria-labelledby="items-title">
          <h2 id="items-title">원문</h2>
          {rows.length ? (
            <ul className="ds-ph-items">{rows.map((r) => <ItemCard key={r.id} row={r} />)}</ul>
          ) : result.ok ? (
            <p className="ds-muted">아직 원문이 없습니다. 새 원문 쓰기로 시작하세요.</p>
          ) : null}
        </section>
      </div>
    </PageMain>
  );
}
