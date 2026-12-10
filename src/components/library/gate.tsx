import Link from "next/link";
import type { ReactNode } from "react";
import { PageMain } from "@/app/_components/page-main";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { StatusNotice } from "@/components/status-notice";
import { getViewer } from "@/lib/auth/viewer";
import { getLibraryStatus } from "@/server/library/service";

const NOT_READY: Record<"not_configured" | "denied" | "not_installed", string> = {
  not_configured: "저장소 연결 값이 없어 자료실을 쓸 수 없습니다(로컬·사본 환경).",
  denied: "승인된 관리자만 자료실을 쓸 수 있습니다.",
  not_installed: "자료실 기록 표가 아직 운영 DB에 없습니다. 적용되면 바로 쓸 수 있습니다.",
};

/**
 * 자료실 세 화면 공용 문지기: 관리자 확인 → 저장소 준비 확인. 통과하면 null, 아니면 그 화면의 안내를 돌려준다.
 * 목록(상단 메뉴 첫 화면)만 사진 띠를 쓰고, 올리기·상세는 띠 없이 제목만(관리자 C안 규칙).
 */
export async function libraryGate(title: string, returnTo: string, withBand: boolean): Promise<ReactNode | null> {
  const viewer = await getViewer();
  const access = decideDistributionAccess(viewer);
  const band = withBand ? LIBRARY_BAND : undefined;
  if (viewer.kind !== "member" || !access.allowed) {
    return (
      <PageMain title={title} band={band} adminWords>
        <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
          {!access.allowed && access.reason === "unauthenticated" ? (
            <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo } }}>로그인</Link>
          ) : null}
        </StatusNotice>
      </PageMain>
    );
  }
  const status = await getLibraryStatus();
  if (!status.ready) {
    return (
      <PageMain title={title} band={band} adminWords>
        <StatusNotice tone="warning" title="자료실을 아직 쓸 수 없습니다">
          <p>{NOT_READY[status.reason]}</p>
        </StatusNotice>
      </PageMain>
    );
  }
  return null;
}

export const LIBRARY_BAND = { kicker: "자료실", photo: "adminSea" as const, position: "62% 38%", lead: "사진·지도·문서 파일을 올리고 찾아 씁니다. 관리자만 볼 수 있습니다." };
