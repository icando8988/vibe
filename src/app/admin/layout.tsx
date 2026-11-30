import Link from "next/link";
import type { ReactNode } from "react";
import { showAdminEntry } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer();
  const canManage = showAdminEntry(viewer);

  return (
    <>
      <a className="ds-skip-link" href="#main-content">본문 바로가기</a>
      <header className="ds-header">
        <div className="ds-container ds-header-inner">
          <Link className="ds-brand" href={canManage ? "/admin" : "/"}>작심천일 관리</Link>
          {canManage ? (
            <nav aria-label="관리자 메뉴" className="ds-nav">
              <Link href="/admin">관리 홈</Link>
              <Link href="/admin/distribution">콘텐츠 배포</Link>
              <Link href="/admin/dev-docs">개발 문서 관리</Link>
              <Link className="ds-account-link" href="/">공개 사이트</Link>
            </nav>
          ) : (
            <Link className="ds-account-link" href="/login?returnTo=%2Fadmin">관리자 로그인</Link>
          )}
        </div>
      </header>
      {children}
    </>
  );
}
