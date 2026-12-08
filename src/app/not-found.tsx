import type { Metadata } from "next";
import Link from "next/link";
import { PageMain } from "./_components/page-main";

// 탭 제목도 본문 제목과 같게(루트 template "%s | 작심천일"). 응답 코드 404는 그대로.
export const metadata: Metadata = { title: "페이지를 찾을 수 없습니다" };

export default function NotFound() {
  return (
    <PageMain title="페이지를 찾을 수 없습니다">
      <p>주소가 바뀌었거나 아직 공개되지 않은 페이지입니다.</p>
      <div className="ds-actions">
        <Link className="ds-button ds-button--secondary" href="/">
          홈으로
        </Link>
        <Link className="ds-text-link" href="/stories">
          이야기 목록 <span aria-hidden="true">→</span>
        </Link>
      </div>
    </PageMain>
  );
}
