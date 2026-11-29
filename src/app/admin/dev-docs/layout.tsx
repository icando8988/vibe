import type { Metadata } from "next";
import type { ReactNode } from "react";

// 하위 화면 색인 금지. Cache-Control private/no-store는 next.config의 /admin/:path* 규칙이 적용된다.
// 접근 판정은 layout이 아니라 각 page(loadDevDocs)에서 한다(하위 이동 시 layout이 다시 렌더되지 않을 수 있음).
export const metadata: Metadata = {
  title: { default: "개발 문서 관리", template: "%s · 개발 문서 관리" },
  robots: { index: false, follow: false },
};

export default function DevDocsLayout({ children }: { children: ReactNode }) {
  return children;
}
