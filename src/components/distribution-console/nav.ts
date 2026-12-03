/**
 * 콘텐츠 배포 콘솔 메뉴 모델(디자인 A, AUTOPOST-DESIGN-A-013). 순수 데이터 — 테스트 대상.
 * 원문이 모든 채널의 시작점이다. 묶음 구성은 아래 CONSOLE_NAV 주석(DIST-DASHBOARD 4묶음 8칸).
 * 글감·AI 생성, 캠페인 등 구현되지 않은 기능은 메뉴에 넣지 않는다(가짜 진입 금지).
 */
export type ConsoleSection = "overview" | "contents" | "jobs" | "media" | "connections" | "controls";

export type NavItem = { key: ConsoleSection; href: string; label: string; mark: string };
export type NavGroup = { label: string; items: readonly NavItem[] };

// DIST-DASHBOARD(Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 2절): 3묶음. 게시 스위치는 실제 게시를 막고 여는 안전장치라 링크 뒤에 숨기지 않고 '연결과 설정' 둘째 칸(Design msg_6e16986510f8, Claude-master msg_8bbc5c4a516b) — 3묶음 6칸.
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
  {
    label: "연결과 설정",
    items: [
      { key: "connections", href: "/admin/distribution/connections", label: "API 등록·플랫폼 연동", mark: "○" },
      { key: "controls", href: "/admin/distribution/controls", label: "게시 스위치", mark: "◐" },
    ],
  },
];

export const ALL_NAV_ITEMS: readonly NavItem[] = CONSOLE_NAV.flatMap((g) => g.items);

/** A안 대표 흐름(대시보드·원문 상세에 같은 단계로 표시). 실행 결과가 아니라 순서 안내다. */
export const CONTENT_FLOW: readonly string[] = ["원문 작성", "채널 초안", "채널별 검토·승인", "개별 실행 준비"];
