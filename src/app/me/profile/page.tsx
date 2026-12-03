import type { Metadata } from "next";
import Link from "next/link";
import { AccountBasicForm, AccountPasswordForm, AccountProfile } from "@/components/account/account-profile";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { StatusNotice } from "@/components/status-notice";
import { PASSWORD_MIN } from "@/lib/auth/email-login";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageMain } from "../../_components/page-main";

export const metadata: Metadata = { title: "내 정보", robots: { index: false, follow: false } };
// 개인 데이터 경로: 정적 생성·공유 캐시 금지
export const dynamic = "force-dynamic";

/**
 * 회원 공용 내 정보(Master msg_1c940c9c8de3: 경로 /me/profile). 로그인한 본인이면 승인 여부와 관계없이 연다.
 * 이름·휴대폰 저장과 회원 비밀번호 변경은 Backend 계약 전이라 동작을 넘기지 않는다(화면에는 준비 중).
 */
export default async function MyProfilePage() {
  const viewer = await getViewer();
  if (viewer.kind !== "member") {
    return (
      <PageMain title="내 정보">
        <StatusNotice tone="warning" title={viewer.reason === "auth_not_configured" ? "로그인 기능이 아직 연결되지 않았습니다" : "로그인이 필요합니다"}>
          <p>내 정보는 본인 확인 후에만 볼 수 있습니다.</p>
        </StatusNotice>
        <div className="ds-actions">
          <Link className="ds-button ds-button--secondary" href={{ pathname: "/login", query: { returnTo: "/me/profile" } }}>로그인하기</Link>
        </div>
      </PageMain>
    );
  }
  const supabase = await createSupabaseServerClient();
  const auth = await supabase?.auth.getUser();
  const email = auth?.data.user?.id === viewer.userId ? (auth.data.user.email ?? null) : null;
  return (
    <PageMain title="내 정보" keepAll>
      <p><Link className="ds-text-link" href="/me">내 참여로 돌아가기</Link></p>
      <AccountProfile
        email={email}
        adminApproved={decideDistributionAccess(viewer).allowed}
        basic={<AccountBasicForm />}
        password={<AccountPasswordForm username={email} min={PASSWORD_MIN} />}
      />
    </PageMain>
  );
}
