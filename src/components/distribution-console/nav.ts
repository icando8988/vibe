/**
 * 콘텐츠 배포 콘솔 메뉴 모델(디자인 A, AUTOPOST-DESIGN-A-013). 순수 데이터 — 테스트 대상.
 * 원문이 모든 채널의 시작점이다. 묶음 구성은 아래 CONSOLE_NAV 주석(DIST-DASHBOARD 4묶음 8칸).
 * 글감·AI 생성, 캠페인 등 구현되지 않은 기능은 메뉴에 넣지 않는다(가짜 진입 금지).
 */
export type ConsoleSection = "overview" | "contents" | "jobs" | "media" | "connections";

export type NavItem = { key: ConsoleSection; href: string; label: string; mark: string };
export type NavGroup = { label: string; items: readonly NavItem[] };

// DIST-DASHBOARD(Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 2절): 3묶음 5칸.
// 자동화(쓰레드·인스타·블로그 자동화)의 입구는 관리자 상단 메뉴다(주인님 결정, Claude-master msg_89e85dd78fc5). 왼쪽 메뉴에는 두지 않는다.
export const CONSOLE_NAV: readonly NavGroup[] = [
  { label: "현황", items: [{ key: "overview", href: "/admin/distribution", label: "대시보드", mark: "▦" }] },
  {
    label: "콘텐츠",
    items: [
      { key: "contents", href: "/admin/distribution/contents", label: "콘텐츠 보관함", mark: "≡" },
      { key: "jobs", href: "/admin/distribution/jobs", label: "예약·작업", mark: "▤" },
      { key: "media", href: "/admin/distribution/media", label: "미디어·권리", mark: "□" },
    ],
  },
  { label: "연결과 설정", items: [{ key: "connections", href: "/admin/distribution/connections", label: "API 등록·플랫폼 연동", mark: "○" }] },
];

export const ALL_NAV_ITEMS: readonly NavItem[] = CONSOLE_NAV.flatMap((g) => g.items);

/** A안 대표 흐름(대시보드·원문 상세에 같은 단계로 표시). 실행 결과가 아니라 순서 안내다. */
export const CONTENT_FLOW: readonly string[] = ["원문 작성", "채널 초안", "채널별 검토·승인", "개별 실행 준비"];
