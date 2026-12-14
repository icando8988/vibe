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
          {/* 12-14 주인님 지시(Codex-master msg_6bcfafc570ae): 공개 머리줄 왼쪽 이름만 Wonderful Odyssey. 문서 제목(탭)과 히어로 라벨(Wonderful_Odyssey)은 그대로. */}
          <Link className="ds-brand" href="/" aria-label="Wonderful Odyssey 홈">
            <span className="ds-brand-symbol" aria-hidden="true">
              {/* 12-14 주인님 지시(agy-design msg_cc240979cd09): 지구본 위를 달리는 자전거 선 그림. 색은 currentColor, 크기는 design.css .ds-brand-logo-svg 한 곳. */}
              <svg className="ds-brand-logo-svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <circle cx="16" cy="16" r="12.5" strokeOpacity="0.45" />
                <ellipse cx="16" cy="16" rx="5.5" ry="12.5" strokeOpacity="0.35" />
                <path d="M4.5 19.5c3.5-1.4 7.5-2.1 11.5-2.1s8 .7 11.5 2.1" strokeOpacity="0.55" />
                <circle cx="10.2" cy="19.8" r="3.4" />
                <circle cx="21.8" cy="19.8" r="3.4" />
                <path d="M10.2 19.8L14.5 13.6h5.1l2.2 6.2M14.5 13.6l1.7 6.2h-6M13.2 11.6h2.6M18.8 11.4h2.1l.9 2.2" />
              </svg>
            </span>
            <span lang="en">Wonderful Odyssey</span>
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
