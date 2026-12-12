"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/** 관리자 상단 메뉴 항목. 주인님 12-03: 자동화 세 칸 추가, 관리 홈·권한 승인 없앰. 12-04: 훈련 기록 관리(/admin/training) 한 칸(Tester 훈련 수정본 5절). 12-06: 자료실(/admin/library)을 개발 문서 앞에(주인님 시안 승인). 12-09: 참여·입금(/admin/participation)을 훈련 기록과 자료실 사이에(Design 참여 시안). 12-10: 발행(/admin/publish)을 콘텐츠 배포 바로 뒤에(Design 발행 허브 시안 3절).
 * 12-10 밤(주인님 운영 메뉴 우선, Codex-master msg_3e204548a53b, msg_01b6a841c5de): 발행 칸을 빼고 다섯 채널을 쓰레드, 인스타, 네이버블로그, 티스토리, 워드프레스 이름과 순서로(자동화 꼬리 뺌).
 *   네 칸은 각 채널 화면(/admin/automation/threads, instagram, blog, wp 복원 키트)으로. 발행 허브(/admin/publish) 화면은 그대로 두되 어느 칸도 활성으로 표시하지 않는다.
 *   티스토리는 운영에 전용 화면이 없어 채널 입구(/admin/automation/tistory)로. 허브 수동 전달 동선이 들어오면 그 입구에서 이어 준다.
 * 12-12(주인님 지시, AGY DESIGN-ADMIN-5CH-3D-BUTTONS-20261212, Codex-master msg_e23cfac06d34): 다섯 채널은 '발행 채널' 묶음 안 3D 단추(ch = data-ch 값), '홈 화면' → '홈화면관리'.
 * 12-12(최신콘텐츠 R4 R2 통합, Codex-master msg_71722a3e5b98): 최신콘텐츠 노출 관리(/admin/latest-content)는 워드프레스 옆 홈화면관리 바로 뒤.
 * 12-12(주인님 지시 "필요 없는 메뉴야 삭제해"): 최신콘텐츠 칸을 상단 메뉴에서 뺌. /admin/latest-content 화면·노출 중지 기능은 주소로 그대로 남김. */
export const ADMIN_MENU = [
  { href: "/admin/distribution", label: "콘텐츠 배포" },
  { href: "/admin/automation/threads", label: "쓰레드", ch: "threads" },
  { href: "/admin/automation/instagram", label: "인스타", ch: "instagram" },
  { href: "/admin/automation/blog", label: "네이버블로그", ch: "naver" },
  { href: "/admin/automation/tistory", label: "티스토리", ch: "tistory" },
  { href: "/admin/automation/wp", label: "워드프레스", ch: "wordpress" },
  { href: "/admin/home-content", label: "홈화면관리" },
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

type AdminMenuItem = { href: string; label: string; ch?: string };

/** 지금 화면(하위 경로 포함) 링크에 aria-current="page"를 단다. 다섯 채널(ch 있음)은 이어진 자리에서 '발행 채널' 묶음 하나로 감싼다. */
export function AdminMenuLinks() {
  const pathname = usePathname() ?? "";
  const link = (item: AdminMenuItem) => {
    const current = pathname === item.href || pathname.startsWith(`${item.href}/`);
    return (
      <Link key={item.href} href={item.href} aria-current={current ? "page" : undefined}
        className={item.ch ? "ds-admin-ch-btn" : undefined} data-ch={item.ch}>
        {item.label}
      </Link>
    );
  };
  const items: readonly AdminMenuItem[] = ADMIN_MENU;
  const out: ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (!item.ch) {
      out.push(link(item));
      continue;
    }
    const group: AdminMenuItem[] = [];
    while (i < items.length && items[i]!.ch) group.push(items[i++]!);
    i--;
    out.push(<span key="channels" role="group" aria-label="발행 채널" className="ds-admin-ch-group">{group.map(link)}</span>);
  }
  return <>{out}</>;
}
