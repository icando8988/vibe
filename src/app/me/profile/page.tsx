import type { Metadata } from "next";
import Link from "next/link";
import { AccountBasicForm, AccountEmailChangeForm, AccountPasswordForm, AccountProfile } from "@/components/account/account-profile";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { StatusNotice } from "@/components/status-notice";
import { PASSWORD_MIN } from "@/lib/auth/email-login";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatPhone, readMyContact, readMyEmailState } from "@/server/member-profile/service";
import { changeMyPasswordAction, requestEmailChangeAction, saveMyProfileAction } from "./actions";
import { myProfileNotice } from "./profile-notice";
import { PageMain } from "../../_components/page-main";

export const metadata: Metadata = { title: "내 정보", robots: { index: false, follow: false } };
// 개인 데이터 경로: 정적 생성·공유 캐시 금지
export const dynamic = "force-dynamic";

/**
 * 회원 공용 내 정보(Master msg_1c940c9c8de3: 경로 /me/profile). 로그인한 본인이면 승인 여부와 관계없이 연다.
 * 이름·휴대폰 저장과 비밀번호 변경은 Backend 계약 BE-MEMBER-PROFILE-CONTRACT 2절(본인만, 결과 notice 11종 허용 목록).
 * 저장된 값을 읽지 못하면 양식을 그리지 않는다(빈 칸 저장 = 지우기라 실수로 지우지 않게).
 */
export default async function MyProfilePage({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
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
  const [params, contact, emailState, supabase] = await Promise.all([searchParams, readMyContact(), readMyEmailState(), createSupabaseServerClient()]);
  const auth = await supabase?.auth.getUser();
  const notice = myProfileNotice(params.notice);
  const email = auth?.data.user?.id === viewer.userId ? (auth.data.user.email ?? null) : null;
  return (
    <PageMain title="내 정보" keepAll>
      <p><Link className="ds-text-link" href="/me">내 참여로 돌아가기</Link></p>
      <AccountProfile
        email={email}
        adminApproved={decideDistributionAccess(viewer).allowed}
        notice={notice ? <StatusNotice tone={notice.tone} title={notice.text} announce>{null}</StatusNotice> : null}
        basic={
          contact.status === "ok" ? (
            <AccountBasicForm action={saveMyProfileAction} name={contact.fullName ?? ""} phone={contact.phone ? formatPhone(contact.phone) : ""} />
          ) : (
            <StatusNotice tone="error" title="저장된 이름과 휴대폰 번호를 불러오지 못했습니다">
              <p>잠시 후 이 화면을 다시 열어 주세요. 불러오기 전에는 저장할 수 없습니다.</p>
            </StatusNotice>
          )
        }
        password={<AccountPasswordForm action={changeMyPasswordAction} username={email} min={PASSWORD_MIN} />}
        // 이메일 상태를 읽지 못하면 바꾸기 양식을 두지 않는다(대기 중인 새 주소를 모르는 채 덮어쓰지 않게).
        emailChange={emailState.status === "ok" ? <AccountEmailChangeForm action={requestEmailChangeAction} returnTo="/me/profile" /> : undefined}
        pendingEmail={emailState.status === "ok" ? emailState.pendingEmail : null}
      />
    </PageMain>
  );
}
