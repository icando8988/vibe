import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageMain } from "../../_components/page-main";
import { saveAdminDisplayName } from "./actions";

export const metadata: Metadata = { title: "관리자 정보", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const notices = {
  saved: "관리자 정보를 저장했습니다.",
  invalid_name: "표시 이름은 40자 이내로 입력해 주세요.",
  save_failed: "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
} as const;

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
  const message = notice === "saved" || notice === "invalid_name" || notice === "save_failed" ? notices[notice] : null;

  return (
    // 좁은 폭 낱말 가운데 끊김 방지('관리|자', '입|력', '표|시'): 관리 홈·승인 화면과 같은 낱말 단위 줄바꿈
    <PageMain title="관리자 정보" keepAll>
      <p><Link className="ds-text-link" href="/admin">관리로 돌아가기</Link></p>
      <dl>
        <dt>로그인 이메일</dt>
        <dd>{email ?? "확인할 수 없습니다."}</dd>
        <dt>관리자 상태</dt>
        <dd>승인됨</dd>
      </dl>
      <p><Link className="ds-text-link" href="/login/update-password">비밀번호 변경</Link></p>
      {message ? <StatusNotice tone={notice === "saved" ? "info" : "error"} title={message} announce>{null}</StatusNotice> : null}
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
    </PageMain>
  );
}
