import Link from "next/link";
import type { ReactNode } from "react";
import { showAdminEntry } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";

/** 승인 관리자에게만 보이는 위쪽 메뉴. 구현된 관리 화면만 넣는다(주인님 12-03 지시). */
const ADMIN_MENU = [
  { href: "/admin", label: "관리 홈" },
  { href: "/admin/distribution", label: "콘텐츠 배포" },
  { href: "/admin/roles", label: "관리자 권한 승인" },
  { href: "/admin/dev-docs", label: "개발 문서 관리" },
  { href: "/admin/profile", label: "내 정보" },
] as const;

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

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer();
  const canManage = showAdminEntry(viewer);
  const signedIn = viewer.kind === "member";

  return (
    <>
      <a className="ds-skip-link" href="#main-content">본문 바로가기</a>
      <header className="ds-header">
        <div className="ds-container ds-header-inner">
          <Link className="ds-brand" href={canManage ? "/admin" : "/"}>작심천일 관리</Link>
          {canManage ? (
            <nav aria-label="관리자 메뉴" className="ds-nav">
              {ADMIN_MENU.map((item) => (
                <Link key={item.href} href={item.href}>{item.label}</Link>
              ))}
              <SignOutButton />
            </nav>
          ) : signedIn ? (
            <SignOutButton />
          ) : (
            <Link className="ds-account-link" href="/login?returnTo=%2Fadmin">관리자 로그인</Link>
          )}
        </div>
      </header>
      {children}
    </>
  );
}
