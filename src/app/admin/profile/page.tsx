import type { Metadata } from "next";
import Link from "next/link";
import { EmailText } from "@/components/email-text";
import { StatusNotice } from "@/components/status-notice";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageMain } from "../../_components/page-main";
import { PASSWORD_MIN } from "@/lib/auth/email-login";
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
} as const;
type NoticeKey = keyof typeof notices;
const SUCCESS: readonly NoticeKey[] = ["saved", "password_saved"];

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
  const [profile, auth, params] = await Promise.all([
    supabase?.from("profiles").select("display_name").eq("id", viewer.userId).maybeSingle(),
    supabase?.auth.getUser(),
    searchParams,
  ]);
  const email = auth?.data.user?.id === viewer.userId ? auth.data.user.email : null;
  const notice = params.notice;
  const key = typeof notice === "string" && Object.hasOwn(notices, notice) ? (notice as NoticeKey) : null;
  const message = key ? notices[key] : null;

  return (
    // 좁은 폭 낱말 가운데 끊김 방지('관리|자', '입|력', '표|시'): 관리 홈·승인 화면과 같은 낱말 단위 줄바꿈
    <PageMain title="관리자 정보" keepAll>
      <p><Link className="ds-text-link" href="/admin">관리로 돌아가기</Link></p>
      <h2>기본 정보</h2>
      <dl className="dc-facts ds-admin-profile-facts">
        <dt>로그인 이메일</dt>
        <dd>{email ? <EmailText email={email} /> : "확인할 수 없습니다."}</dd>
        <dt>관리자 상태</dt>
        <dd>승인됨</dd>
      </dl>
      {message ? <StatusNotice tone={key && SUCCESS.includes(key) ? "info" : "error"} title={message} announce>{null}</StatusNotice> : null}
      {profile?.data && !profile.error ? (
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
      <h2 className="ds-admin-profile-password">비밀번호 변경</h2>
      <form className="ds-editor-fields" action={changeAdminPassword}>
        <input type="text" name="username" autoComplete="username" defaultValue={email ?? ""} hidden readOnly />
        <label htmlFor="admin-current-password">현재 비밀번호</label>
        <input id="admin-current-password" name="currentPassword" type="password" autoComplete="current-password" required />
        <label htmlFor="admin-new-password">새 비밀번호</label>
        <input id="admin-new-password" name="newPassword" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required aria-describedby="admin-new-password-help" />
        <p id="admin-new-password-help" className="ds-muted">{PASSWORD_MIN}자 이상, 현재와 다른 비밀번호로 정하세요.</p>
        <label htmlFor="admin-new-password-confirm">새 비밀번호 확인</label>
        <input id="admin-new-password-confirm" name="newPasswordConfirm" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required />
        <div className="ds-actions">
          <button className="ds-button ds-button--primary" type="submit">비밀번호 바꾸기</button>
        </div>
      </form>
    </PageMain>
  );
}
