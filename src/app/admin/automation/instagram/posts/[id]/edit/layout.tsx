import type { ReactNode } from "react";
import { KitLinkSlot } from "@/app/admin/publish/_source/kit-link-slot";

// 사이트 쪽 편집 경로 틀: 키트 편집 화면(page.tsx, 키트 그대로) 위에 공통 원문 띠만 얹는다.
// 이용 권한은 위 자동화 틀이 이미 확인한다. 원문 연결을 못 읽으면 띠 없이 키트 화면만 보인다.
export default async function InstagramPostEditSourceLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <KitLinkSlot channel="instagram" kitPostId={id} />
      {children}
    </>
  );
}
