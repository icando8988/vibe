import Link from "next/link";
import { showAdminEntry } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
import { PageMain } from "@/app/_components/page-main";

/**
 * 자동화 화면 자리(준비 중). 주인님 12-03 결정: 쓰레드·인스타·블로그 자동화 키트를 사이트 안으로 이식, 입구는 상단 메뉴.
 * 이식이 끝나기 전까지 승인 관리자에게 준비 중 안내만 보인다. 실제 기능·공급자 호출 없음.
 */
export async function AutomationPreparing({ title, needs }: { title: string; needs: readonly string[] }) {
  const viewer = await getViewer();
  if (!showAdminEntry(viewer)) {
    return (
      <PageMain title={title} keepAll>
        <p>승인된 관리자만 이용할 수 있습니다.</p>
        <p><Link className="ds-text-link" href="/login?returnTo=%2Fadmin">관리자 로그인</Link></p>
      </PageMain>
    );
  }
  return (
    // A안 사진 띠: 머리말은 메뉴 이름, h1은 "준비 중입니다"(문서 제목은 각 page metadata가 그대로 맡는다).
    <PageMain title="준비 중입니다" keepAll band={{ kicker: title, photo: "adminRoadWide", position: "65% 48%", lead: "기능을 옮기는 대로 이 화면에서 쓸 수 있습니다." }}>
      <h2>필요한 연결</h2>
      <ul>
        {needs.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <p><Link className="ds-text-link" href="/admin/distribution/connections">API 등록·플랫폼 연동으로 이동</Link></p>
    </PageMain>
  );
}
