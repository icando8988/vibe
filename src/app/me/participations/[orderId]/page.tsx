/**
 * 입금 안내(FRONT-MEMBER-PARTICIPATION, Design 시안 applied.html). 로그인한 승인 회원 본인의 신청 한 건.
 * - 회원 번호는 세션에서만(getViewer). 남의 신청·없는 신청은 서버가 빈 목록을 돌려줘 없는 화면(404).
 * - 받는 계좌는 서버가 입금할 차례(진행 중 입금 전·입금 알림, 기한 안)에만 준다. 없으면 자리 안내.
 * - 입금할 차례가 아니면 내 참여와 같은 한 줄(상태·단추)을 보인다.
 * 본문 틀은 PageMain과 같은 랜드마크(main#main-content)이고, 위치 줄과 안내가 제목 위에 오도록 직접 그린다.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { decideAccess, getViewer } from "@/lib/auth/viewer";
import { listMyParticipations } from "@/server/participations/service";
import { isPayable, kstDateTime, parseMemberOrder, won } from "../../_participation/labels";
import { DoneNotice, OffNotice } from "../../_participation/my-participations";
import { OrderItem, ReportForm } from "../../_participation/order-list";

export const metadata: Metadata = { title: "입금 안내", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="ds-main ds-main--keep-all">
      <div className="ds-container ds-section app-prose ds-mp-page">
        <nav aria-label="현재 위치" className="ds-breadcrumb">
          <Link href="/">홈</Link>
          <span aria-hidden="true">/</span>
          <Link href="/me">내 참여</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{title}</span>
        </nav>
        {children}
      </div>
    </main>
  );
}

export default async function PaymentGuidePage({ params, searchParams }: { params: Promise<{ orderId: string }>; searchParams?: Promise<{ notice?: string }> }) {
  const { orderId } = await params;
  if (!UUID.test(orderId)) notFound();
  const notice = (await searchParams)?.notice;
  const viewer = await getViewer();
  const access = decideAccess(viewer, "approved_member");
  if (!access.allowed || viewer.kind !== "member") {
    const login = !access.allowed && (access.reason === "unauthenticated" || access.reason === "auth_not_configured");
    return (
      <Frame title="입금 안내">
        <h1>입금 안내</h1>
        <StatusNotice tone="warning" title={login ? "로그인이 필요합니다" : "참여할 수 있는 회원 상태가 아닙니다"}>
          <p>입금 안내는 신청한 본인만 볼 수 있습니다.</p>
        </StatusNotice>
        {login ? (
          <div className="ds-actions">
            <Link className="ds-button ds-button--secondary" href={{ pathname: "/login", query: { returnTo: `/me/participations/${orderId}` } }}>로그인하기</Link>
          </div>
        ) : null}
      </Frame>
    );
  }

  const out = await listMyParticipations({ userId: viewer.userId, orderId });
  if (!out.ok) {
    return (
      <Frame title="입금 안내">
        <h1>입금 안내</h1>
        {out.code === "TRANSACTIONS_DISABLED" ? (
          <OffNotice />
        ) : (
          <StatusNotice tone="error" title="신청을 불러오지 못했습니다"><p>{out.message}</p></StatusNotice>
        )}
      </Frame>
    );
  }
  const o = out.items.length > 0 ? parseMemberOrder(out.items[0]) : null;
  if (!o) notFound();

  if (!isPayable(o)) {
    return (
      <Frame title="입금 안내">
        <DoneNotice show={notice === "done"} />
        <h1>입금 안내</h1>
        <p>이 신청은 지금 입금할 차례가 아닙니다. 지금 상태는 아래와 같습니다.</p>
        <ol className="ds-mp-list">
          <OrderItem o={o} back="guide" />
        </ol>
        <div className="ds-actions">
          <Link className="ds-text-link" href="/me">내 참여로 돌아가기</Link>
        </div>
      </Frame>
    );
  }

  const deadline = kstDateTime(o.expiresAt);
  const pa = o.paymentAccount;
  return (
    <Frame title="입금 안내">
      {notice === "applied" ? (
        <StatusNotice tone="info" title="신청을 받았습니다" announce>
          <p>{o.bookTitle} {o.quantity.toLocaleString("ko-KR")}권을 잡아 두었습니다. 아래 기한 안에 입금해 주세요.</p>
        </StatusNotice>
      ) : null}
      <h1>입금 안내</h1>
      {o.lastReport?.status === "rejected" ? (
        <StatusNotice tone="error" title="알려 주신 입금을 통장에서 찾지 못했습니다">
          <p>{o.lastReport.memberMessage ? `운영자 안내: ${o.lastReport.memberMessage} ` : ""}보낸 이름과 금액을 확인한 뒤 다시 알려 주세요.</p>
        </StatusNotice>
      ) : null}
      <section className="ds-mp-card ds-mp-pay" aria-labelledby="pay-amount">
        <h2 id="pay-amount" className="ds-mp-pay-label">보내실 돈</h2>
        <p className="ds-mp-pay-amount">{won(o.totalKrw)}</p>
        <dl>
          <div>
            <dt>받는 계좌</dt>
            <dd>
              {pa ? (
                <>
                  {pa.bankName} {pa.accountNumber}
                  <small>예금주 {pa.holderName}</small>
                </>
              ) : (
                <span className="ds-mp-pending">받는 계좌가 아직 정해지지 않았습니다. 운영자가 계좌를 넣으면 이 자리에 나옵니다.</span>
              )}
            </dd>
          </div>
          <div>
            <dt>입금 기한</dt>
            <dd className="ds-mp-deadline">
              {deadline ? `${deadline}까지` : "기한 정보 없음"}
              <small>신청 뒤 72시간이 지나면 신청이 풀립니다. 모집 마감이 더 빠르면 마감 때까지입니다.</small>
            </dd>
          </div>
          <div>
            <dt>보내는 분 이름</dt>
            <dd>
              입금 알림 메모에 통장에 찍힐 보내는 분 이름을 적어 주세요.
              <small>운영자가 금액과 이 이름으로 통장을 맞춰 봅니다. 금액이 다르면 확인이 늦어집니다.</small>
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="report-title" className="ds-mp-report">
        <h2 id="report-title">입금하셨나요?</h2>
        <p>보낸 뒤 알려 주시면 운영자가 통장을 확인합니다. 알려 주신 뒤에는 확인하는 동안 신청이 풀리지 않습니다.</p>
        {o.canReportPayment ? <ReportForm o={o} back="guide" /> : null}
        <div className="ds-actions">
          <Link className="ds-text-link" href="/me">내 참여에서 나중에 하기 <span aria-hidden="true">→</span></Link>
        </div>
      </section>
    </Frame>
  );
}
