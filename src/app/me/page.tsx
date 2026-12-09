import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "../../components/status-notice";
import { decideAccess, getViewer } from "@/lib/auth/viewer";
import { showAdminEntry } from "@/components/distribution-console/access";
import { PageMain } from "../_components/page-main";
import { MemberParticipations } from "./_participation/my-participations";

export const metadata: Metadata = { title: "내 참여", robots: { index: false, follow: false } };
// 개인 데이터 경로: 정적 생성·공유 캐시 금지
export const dynamic = "force-dynamic";

function SignOut() {
  return (
    <form action="/auth/signout" method="post">
      <button className="ds-button ds-button--secondary" type="submit">
        로그아웃
      </button>
    </form>
  );
}

export default async function MyPage({ searchParams }: { searchParams?: Promise<{ notice?: string }> }) {
  const viewer = await getViewer();
  const access = decideAccess(viewer, "approved_member");

  if (!access.allowed) {
    if (access.reason === "pending_approval" || access.reason === "forbidden") {
      const pending = access.reason === "pending_approval";
      return (
        <PageMain title="내 참여">
          <StatusNotice tone={pending ? "info" : "warning"} title={pending ? "회원 승인 대기 중입니다" : "참여할 수 없는 계정 상태입니다"}>
            <p>
              {pending
                ? "가입이 접수되었습니다. 운영자가 승인하면 참여 내역을 볼 수 있습니다."
                : "계정 상태 때문에 참여 기능을 쓸 수 없습니다. 문의가 필요하면 운영자에게 연락해 주세요."}
            </p>
          </StatusNotice>
          <div className="ds-actions">
            <Link className="ds-button ds-button--secondary" href="/me/profile">
              내 정보
            </Link>
            <SignOut />
          </div>
        </PageMain>
      );
    }
    const title = access.reason === "auth_not_configured" ? "로그인 기능이 아직 연결되지 않았습니다" : "로그인이 필요합니다";
    return (
      <PageMain title="내 참여">
        <StatusNotice tone="warning" title={title}>
          <p>내 참여 내역은 본인 확인 후에만 볼 수 있습니다.</p>
        </StatusNotice>
        <div className="ds-actions">
          <Link className="ds-button ds-button--secondary" href="/login?returnTo=%2Fme">
            로그인하기
          </Link>
        </div>
      </PageMain>
    );
  }

  // FRONT-MEMBER-PARTICIPATION: 본인 신청 목록(Backend 회원 목록 함수, 세션 회원 번호만).
  const notice = (await searchParams)?.notice;
  const body = viewer.kind === "member" ? await MemberParticipations({ userId: viewer.userId, done: notice === "done" }) : null;
  return (
    <PageMain title="내 참여" keepAll>
      {body}
      <div className="ds-actions">
        {/* DQ-04: 승인된 관리자(D1)에게만 관리 진입. /admin과 콘솔은 각자 다시 판정한다. */}
        {showAdminEntry(viewer) ? (
          <Link className="ds-button ds-button--secondary" href="/admin">
            관리
          </Link>
        ) : null}
        <Link className="ds-button ds-button--secondary" href="/me/profile">
          내 정보
        </Link>
        <SignOut />
      </div>
    </PageMain>
  );
}
