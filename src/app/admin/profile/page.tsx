import type { Metadata } from "next";
import Link from "next/link";
import { AccountEmailChangeForm, AccountPasswordForm, AccountProfile } from "@/components/account/account-profile";
import { EMAIL_CHANGE_NOTICES, EMAIL_CHANGE_SUCCESS } from "@/components/account/email-change-notice";
import { StatusNotice } from "@/components/status-notice";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageMain } from "../../_components/page-main";
import { PASSWORD_MIN } from "@/lib/auth/email-login";
import { readMyEmailState } from "@/server/member-profile/service";
// 이메일 변경은 회원 공용 동작을 같이 쓴다(Backend BE-EMAIL-CHANGE-CONTRACT 2절, returnTo=/admin/profile).
import { requestEmailChangeAction } from "../../me/profile/actions";
import { changeAdminPassword, saveAdminDisplayName } from "./actions";

export const metadata: Metadata = { title: "관리자 정보", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const notices = {
  saved: "관리자 정보를 저장했습니다.",
  invalid_name: "표시 이름은 40자 이내로 입력해 주세요.",
  save_failed: "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  password_saved: "비밀번호를 바꿨습니다.",
  current_required: "현재 비밀번호를 입력해 주세요.",
  current_wrong: "현재 비밀번호가 맞지 않습니다.",
  invalid_password: `새 비밀번호는 ${PASSWORD_MIN}자 이상, 현재와 다른 비밀번호로 정해 주세요.`,
  password_mismatch: "새 비밀번호를 두 번 똑같이 입력해 주세요.",
  rate_limited: "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  password_failed: "비밀번호를 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.",
  ...EMAIL_CHANGE_NOTICES,
} as const;
type NoticeKey = keyof typeof notices;
const SUCCESS: readonly NoticeKey[] = ["saved", "password_saved", ...EMAIL_CHANGE_SUCCESS];

export default async function AdminProfilePage({ searchParams }: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const viewer = await getViewer();
  const access = decideDistributionAccess(viewer);

  if (viewer.kind !== "member" || !access.allowed) {
    return (
      <PageMain title="관리자 정보">
        <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
          {!access.allowed && access.reason === "unauthenticated" ? (
            <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo: "/admin/profile" } }}>로그인</Link>
          ) : null}
        </StatusNotice>
      </PageMain>
    );
  }

  const supabase = await createSupabaseServerClient();
  const [profile, auth, params, emailState] = await Promise.all([
    supabase?.from("profiles").select("display_name").eq("id", viewer.userId).maybeSingle(),
    supabase?.auth.getUser(),
    searchParams,
    readMyEmailState(),
  ]);
  const email = auth?.data.user?.id === viewer.userId ? auth.data.user.email : null;
  const notice = params.notice;
  const key = typeof notice === "string" && Object.hasOwn(notices, notice) ? (notice as NoticeKey) : null;
  const message = key ? notices[key] : null;

  return (
    // 좁은 폭 낱말 가운데 끊김 방지('관리|자', '입|력', '표|시'): 낱말 단위 줄바꿈
    <PageMain title="관리자 정보" keepAll band={{ kicker: "내 정보", photo: "adminHand", position: "68% 44%" }}>
      <p><Link className="ds-text-link" href="/admin/distribution">콘텐츠 배포로 돌아가기</Link></p>
      {/* 회원 공용 부품(/me/profile과 같은 순서). 관리자만 표시 이름 저장·비밀번호 재인증 변경 동작을 넘긴다(Backend). */}
      <AccountProfile
        email={email ?? null}
        adminApproved
        notice={message ? <StatusNotice tone={key && SUCCESS.includes(key) ? "info" : "error"} title={message} announce>{null}</StatusNotice> : null}
        basic={profile?.data && !profile.error ? (
          <form className="ds-editor-fields" action={saveAdminDisplayName}>
            <label htmlFor="admin-display-name">표시 이름</label>
            <input id="admin-display-name" name="displayName" defaultValue={profile.data.display_name ?? ""} autoComplete="nickname" maxLength={80} aria-describedby="admin-display-name-help" />
            <p id="admin-display-name-help" className="ds-muted">40자 이내로 입력하세요. 비워 두면 표시 이름이 지워집니다.</p>
            <div className="ds-actions">
              <button className="ds-button ds-button--primary" type="submit">저장</button>
            </div>
          </form>
        ) : (
          <StatusNotice tone="error" title="관리자 정보를 불러오지 못했습니다">
            <p>페이지를 새로고침해 다시 시도하세요.</p>
          </StatusNotice>
        )}
        password={<AccountPasswordForm action={changeAdminPassword} username={email ?? null} min={PASSWORD_MIN} idPrefix="admin" />}
        emailChange={emailState.status === "ok" ? <AccountEmailChangeForm action={requestEmailChangeAction} returnTo="/admin/profile" idPrefix="admin" /> : undefined}
        pendingEmail={emailState.status === "ok" ? emailState.pendingEmail : null}
      />
    </PageMain>
  );
}
