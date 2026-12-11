"use client";
/**
 * 채널 입구의 '공통 원문에서 시작' 띠(화면 부품). 키트 틀(사이트 쪽)에서 KitStartSlot이 관리자일 때만 부른다.
 * 키트 틀은 모든 하위 화면을 감싸므로 지금 주소가 그 채널의 입구나 새 글 화면일 때만 보인다(paths와 정확히 같을 때).
 * 링크는 기존 원문 고르기(/admin/publish/new?channel=…) 하나다. 새 원문과 기존 원문 고르기는 그 화면에서 한다.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";

export function KitStartBar({ label, href, paths }: { label: string; href: string; paths: readonly string[] }) {
  const path = (usePathname() ?? "").replace(/\/+$/, "");
  if (!paths.includes(path)) return null;
  return (
    <nav className="ds-cs-kit-slot ds-cs-start" aria-label="공통 원문에서 시작">
      <div className="ds-cs-ver ds-cs-kit">
        <p className="ds-cs-ver-head"><strong>공통 원문에서 시작하기</strong></p>
        <p className="ds-cs-ver-note">{`저장된 원문을 골라 ${label} 초안을 만들거나, 새 원문을 써서 다른 채널과 함께 쓸 수 있습니다. 자동으로 올리지 않습니다.`}</p>
        <p><Link className="ds-button ds-button--secondary" href={href}>{`원문 골라 ${label} 글 시작`}</Link></p>
      </div>
    </nav>
  );
}
