"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/** 관리자 상단 메뉴 항목. 주인님 12-03: 자동화 세 칸 추가, 관리 홈·권한 승인 없앰. 12-04: 훈련 기록 관리(/admin/training) 한 칸(Tester 훈련 수정본 5절). 12-06: 자료실(/admin/library)을 개발 문서 앞에(주인님 시안 승인). 12-09: 참여·입금(/admin/participation)을 훈련 기록과 자료실 사이에(Design 참여 시안). 12-10: 발행(/admin/publish)을 콘텐츠 배포 바로 뒤에(Design 발행 허브 시안 3절). 12-11: 홈 화면(/admin/home-content)을 훈련 기록 앞에(HOME-CONTENT r1, Codex-master msg_812569c4584b). */
export const ADMIN_MENU = [
  { href: "/admin/distribution", label: "콘텐츠 배포" },
  { href: "/admin/publish", label: "발행" },
  { href: "/admin/automation/threads", label: "쓰레드 자동화" },
  { href: "/admin/automation/instagram", label: "인스타 자동화" },
  { href: "/admin/automation/blog", label: "블로그 자동화" },
  { href: "/admin/home-content", label: "홈 화면" },
  { href: "/admin/training", label: "훈련 기록" },
  { href: "/admin/participation", label: "참여·입금" },
  { href: "/admin/library", label: "자료실" },
  { href: "/admin/dev-docs", label: "개발 문서" },
  { href: "/admin/profile", label: "내 정보" },
] as const;

/**
 * 좁은 화면 '관리 메뉴' 접기. 화면 주소가 바뀌면 닫힌 상태로 다시 그린다(key=주소, Tester 참고 2: 이동 뒤에도 펼쳐진 채 남던 것).
 * 서버가 그린 처음 모양은 그대로 닫힌 details다.
 */
export function AdminMobileMenu({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  return (
    <details key={pathname} className="ds-admin-menu-mobile">
      {children}
    </details>
  );
}

/** 지금 화면(하위 경로 포함) 링크에 aria-current="page"를 단다. */
export function AdminMenuLinks() {
  const pathname = usePathname() ?? "";
  return (
    <>
      {ADMIN_MENU.map((item) => {
        const current = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link key={item.href} href={item.href} aria-current={current ? "page" : undefined}>
            {item.label}
          </Link>
        );
      })}
    </>
  );
}
