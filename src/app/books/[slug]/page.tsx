/**
 * 책 한 권 + 참여 칸(FRONT-MEMBER-PARTICIPATION, Design 시안 book.html). 값은 Backend 공개 읽기 getPublicBook 그대로.
 * - 없는 책·초안·비공개는 서버가 모두 not_found → 404. 읽기 실패(unavailable)는 빈 책처럼 보이지 않게 "잠시 뒤" 안내.
 * - 참여 칸 상태는 _book/labels.ts joinState(시안 2절 상태표). 신청은 승인 회원만, 회원 번호는 세션에서만.
 * - 요청 번호(idempotency key)는 화면을 그릴 때마다 새로 만든다(같은 화면에서 두 번 보내도 신청은 하나).
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { decideAccess, getViewer } from "@/lib/auth/viewer";
import { PARTICIPATION_POLICY } from "@/lib/domain/participation-policy";
import { getPublicBook } from "@/server/books/public-service";
import { kstDateTime, won } from "@/app/me/_participation/labels";
import { ApplyForm } from "../_book/apply-form";
import { campaignFacts, goalOf, joinState, pickCampaign, rules, type JoinState, type Viewer } from "../_book/labels";

export const metadata: Metadata = { title: "책과 참여" };
export const dynamic = "force-dynamic";

/** 요청마다 새로 정하는 값(force-dynamic 화면이라 요청 한 번에 한 번 그림): 지금 시각, 새 요청 번호 */
const requestNow = () => Date.now();
const freshIdempotencyKey = () => crypto.randomUUID();

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="ds-main ds-main--keep-all">
      <div className="ds-container ds-section app-prose ds-mp-page">
        <nav aria-label="현재 위치" className="ds-breadcrumb">
          <Link href="/">홈</Link>
          <span aria-hidden="true">/</span>
          <Link href="/books">책과 참여</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{title}</span>
        </nav>
        {children}
      </div>
    </main>
  );
}

function Notice({ tone = "info", title, children }: { tone?: "info" | "warning"; title: string; children?: ReactNode }) {
  return <StatusNotice tone={tone} title={title}>{children ?? null}</StatusNotice>;
}

function JoinBody({ s, slug, campaignId, ebook, ruleLines }: { s: JoinState; slug: string; campaignId: string | null; ebook: boolean; ruleLines: string[] }) {
  switch (s.kind) {
    case "none":
      return <p>아직 모집 정보가 없습니다. 모집이 정해지면 이 자리에서 안내합니다.</p>;
    case "external":
      return s.url ? (
        <p><a className="ds-button ds-button--primary" href={s.url} rel="noopener noreferrer">외부 판매처에서 참여하기</a></p>
      ) : (
        <p>이 책은 외부 판매처에서 참여합니다. 주소가 정해지면 이 자리에서 안내합니다.</p>
      );
    case "shortfall":
      return (
        <Notice tone="warning" title="모집이 목표에 못 미쳐 취소되었습니다">
          <p>입금하신 돈은 전액 돌려드립니다. 돌려받으실 계좌는 <Link className="ds-text-link" href="/me">내 참여</Link>에서 적어 주세요.</p>
        </Notice>
      );
    case "not_open": {
      const at = kstDateTime(s.opensAt);
      return <Notice title={at ? `${at}부터 신청할 수 있습니다` : "아직 모집 전입니다"} />;
    }
    case "ended":
      return <Notice title="모집이 끝났습니다"><p>신청하신 분은 <Link className="ds-text-link" href="/me">내 참여</Link>에서 진행 상황을 확인하실 수 있습니다.</p></Notice>;
    case "off":
      return <Notice tone="warning" title="지금은 신청을 받지 않습니다"><p>참여 정책과 인증이 준비되면 이 자리에서 신청할 수 있습니다.</p></Notice>;
    case "no_price":
      return <p>가격이 정해지면 신청할 수 있습니다.</p>;
    case "login":
      return (
        <p>
          <Link className="ds-button ds-button--primary" href={{ pathname: "/login", query: { returnTo: `/books/${slug}` } }}>로그인하고 신청하기</Link>
        </p>
      );
    case "not_approved":
      return <Notice tone="warning" title="회원 승인 뒤 신청할 수 있습니다"><p>가입이 승인되면 이 화면에서 바로 신청할 수 있습니다.</p></Notice>;
    case "limit":
      return (
        <Notice title={`1인 최대 ${s.limit}권까지 신청할 수 있습니다`}>
          <p>이미 {s.held}권을 신청하셨습니다. 수량을 바꾸려면 <Link className="ds-text-link" href="/me">내 참여</Link>에서 신청을 취소한 뒤 다시 신청해 주세요.</p>
        </Notice>
      );
    case "sold_out":
      return <Notice title="남은 수량이 없습니다"><p>입금 기한이 지나 풀리는 신청이 있으면 다시 신청할 수 있습니다.</p></Notice>;
    case "apply":
      return (
        <ApplyForm
          campaignId={campaignId ?? ""}
          slug={slug}
          idempotencyKey={freshIdempotencyKey()}
          policyVersion={PARTICIPATION_POLICY.version}
          unit={s.unit}
          shipping={s.shipping}
          maxQty={s.maxQty}
          held={s.held}
          ebook={ebook}
          rules={ruleLines}
        />
      );
  }
}

export default async function BookPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const viewer = await getViewer();
  const viewerId = viewer.kind === "member" ? viewer.userId : null;
  const out = await getPublicBook({ slug, viewerId });
  if (out.status === "not_found") notFound();
  if (out.status === "unavailable") {
    return (
      <Frame title="책">
        <h1>책 정보</h1>
        <StatusNotice tone="warning" title="책 정보를 잠시 불러오지 못했습니다"><p>잠시 뒤 다시 열어 주세요.</p></StatusNotice>
      </Frame>
    );
  }
  const book = out.book;
  const c = pickCampaign(book);
  const who: Viewer = viewer.kind !== "member" ? "anonymous" : decideAccess(viewer, "approved_member").allowed ? "member" : "not_approved";
  const s = joinState(book, c, { live: out.transactions_live, viewer: who, now: requestNow() });
  const goal = c ? goalOf(c) : null;
  const ebook = book.format === "ebook";
  return (
    <Frame title={book.title}>
      <div className="ds-mp-book">
        <div className="ds-mp-book-grid">
          <section className="ds-mp-intro" aria-labelledby="book-title">
            <p className="ds-eyebrow">{ebook ? "전자책" : "종이책"} · 함께 만드는 책</p>
            <h1 id="book-title">{book.title}</h1>
            {book.description ? <p className="ds-lead">{book.description}</p> : null}
            {c && c.channel === "direct" ? (
              <dl className="ds-mp-facts">
                {campaignFacts(book, c).map(([k, v]) => [<dt key={`t-${k}`}>{k}</dt>, <dd key={`d-${k}`}>{v}</dd>])}
              </dl>
            ) : null}
          </section>
          <section className="ds-mp-card" aria-labelledby="join-title">
            <h2 id="join-title">참여 신청</h2>
            {c && c.channel === "direct" && c.unit_price_krw !== null ? (
              <p className="ds-mp-price">{won(c.unit_price_krw)} <small>/ 1권</small></p>
            ) : null}
            {c && c.channel === "direct" ? (
              <div className="ds-mp-goal">
                {goal ? (
                  <>
                    <p>목표 {goal.goal.toLocaleString("ko-KR")}권 중 <strong>{goal.verified.toLocaleString("ko-KR")}권</strong> 입금 확인</p>
                    <div className="ds-mp-goal-bar" role="img" aria-label={`목표 ${goal.goal}권 중 ${goal.verified}권 입금 확인, ${goal.percent}%`}>
                      <span style={{ width: `${goal.percent}%` }} />
                    </div>
                  </>
                ) : (
                  <p><strong>{c.verified_qty.toLocaleString("ko-KR")}권</strong> 입금 확인</p>
                )}
                <small>
                  신청은 받았지만 아직 입금 확인 전인 수량은 목표에 넣지 않습니다.{c.remaining_qty !== null ? ` 남은 수량 ${c.remaining_qty.toLocaleString("ko-KR")}권.` : ""}
                </small>
              </div>
            ) : null}
            <JoinBody s={s} slug={book.slug} campaignId={c?.id ?? null} ebook={ebook} ruleLines={rules(book)} />
          </section>
        </div>
      </div>
    </Frame>
  );
}
