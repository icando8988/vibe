import Link from "next/link";
import type { ReactNode } from "react";
import { AdminMenuLinks, AdminMobileMenu } from "@/components/admin/admin-menu-links";
import { showAdminEntry } from "@/components/distribution-console/access";
import { EmailText } from "@/components/email-text";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** POST /auth/signout(같은 출처 폼만 허용)으로 세션을 끝낸다. 로그인한 사람이면 승인 여부와 관계없이 보인다. */
function SignOutButton() {
  return (
    <form action="/auth/signout" method="post">
      <button className="ds-button ds-button--secondary" type="submit">
        로그아웃
      </button>
    </form>
  );
}

/** 로그인한 계정의 이메일. 세션 사용자 id가 viewer와 같을 때만 쓴다. 못 읽으면 null(머리에 표시하지 않음). */
async function signedInEmail(userId: string): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  return data.user?.id === userId ? data.user.email ?? null : null;
}

/** 우상단 계정 표시(주인님 12-03 "어떤 계정으로 로그인한지 알 수가 없잖아"). */
function AccountLabel({ email }: { email: string | null }) {
  if (!email) return null;
  // 화면은 @ 뒤와 점 뒤에서만 줄을 나누고, 낭독은 "로그인 계정 <주소>" 한 덩어리(공용 EmailText, ADMIN-EMAIL-WRAP).
  return (
    <span className="ds-brand-caption">
      <EmailText email={email} srPrefix="로그인 계정 " />
    </span>
  );
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer();
  const canManage = showAdminEntry(viewer);
  const signedIn = viewer.kind === "member";
  const email = viewer.kind === "member" ? await signedInEmail(viewer.userId) : null;

  return (
    <>
      <a className="ds-skip-link" href="#main-content">본문 바로가기</a>
      {/* A안(주인님 12-04 선택): 관리자 머리만 남색. 공개 머리(.ds-header)는 그대로. */}
      <header className="ds-header ds-header--admin">
        <div className="ds-container ds-header-inner">
          <Link className="ds-brand" href={canManage ? "/admin/distribution" : "/"}>작심천일 관리</Link>
          {canManage ? (
            <>
              {/* 승인 관리자 위쪽 메뉴(ADMIN_MENU는 admin-menu-links). 1240px 이하에서는 아래 '관리 메뉴'로 접는다(화면이 바뀌면 닫힘)(Design 12-03 권고). */}
              <nav aria-label="관리자 메뉴" className="ds-nav">
                <AdminMenuLinks />
                <AccountLabel email={email} />
                <SignOutButton />
              </nav>
              <AdminMobileMenu>
                <summary>관리 메뉴</summary>
                <nav aria-label="관리자 메뉴(모바일)">
                  <AdminMenuLinks />
                  <AccountLabel email={email} />
                  <SignOutButton />
                </nav>
              </AdminMobileMenu>
            </>
          ) : signedIn ? (
            <div className="ds-nav">
              <AccountLabel email={email} />
              <SignOutButton />
            </div>
          ) : (
            <Link className="ds-account-link" href="/login?returnTo=%2Fadmin">관리자 로그인</Link>
          )}
        </div>
      </header>
      {children}
    </>
  );
}
