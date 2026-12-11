'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
const navigation = [
  { href: '/about', label: '도전 이야기' },
  { href: '/latest-content', label: '최신콘텐츠' },
  { href: '/stories', label: '이야기 목록' },
  { href: '/how-it-works', label: '참여 안내' },
  { href: '/books', label: '책 준비 안내' },
];

export function SiteHeader() {
  const pathname = usePathname();
  if (pathname === '/admin' || pathname?.startsWith('/admin/')) return null;

  return (
    <>
      <a className="ds-skip-link" href="#main-content">본문 바로가기</a>
      <header className="ds-header">
        <div className="ds-container ds-header-inner">
          <Link className="ds-brand" href="/" aria-label="작심천일 홈">
            <span className="ds-brand-symbol" aria-hidden="true">↗</span>
            <span>작심천일</span>
          </Link>
          <nav aria-label="주요 메뉴" className="ds-nav">
            {navigation.map(({ href, label }) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>{label}</Link>)}
            <Link className="ds-account-link" href="/login">로그인/가입</Link>
          </nav>
        </div>
      </header>
    </>
  );
}
