import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { getHomeContentAdmin } from "@/server/home-content/admin";
import { PageMain } from "../../_components/page-main";
import { saveHomeContentAction } from "./actions";
import { HomeContentForm } from "./_view/home-content-form";
import { homeContentPageNotice } from "./_view/home-content-labels";

/**
 * 홈 화면 문구·수치 관리(HOME-CONTENT r1, Codex-master msg_812569c4584b). 시안 DESIGN-ADMIN-HOME-EDITOR-20261211(AGY-design).
 * 관리자 확인과 조회는 Backend getHomeContentAdmin()(승인 관리자 + DB 함수 재확인)이 한다. 이 화면은 결과만 그리고
 * 저장은 서버 동작 saveHomeContentAction 하나에 잇는다. DB·서비스 키를 직접 쓰지 않는다.
 * ?notice=는 저장 뒤 서버 동작이 붙이는 saved|unchanged만 받는다(그 밖의 값은 무시).
 */
export const metadata: Metadata = { title: "홈 화면 문구와 수치 수정", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "홈 화면 문구와 수치 수정";
const EYEBROW = "공개 홈 관리";

export default async function AdminHomeContentPage({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
  const [result, params] = await Promise.all([getHomeContentAdmin(), searchParams]);
  const notice = homeContentPageNotice(params.notice);

  if (result.status !== "ok") {
    return (
      <PageMain eyebrow={EYEBROW} title={TITLE} adminWords>
        {result.status === "denied" ? (
          <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
            <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo: "/admin/home-content" } }}>로그인</Link>
          </StatusNotice>
        ) : result.status === "not_ready" ? (
          <StatusNotice tone="warning" title="저장소 연결이 아직 준비되지 않았습니다">
            <p>연결 설정이 끝나면 이 화면을 쓸 수 있습니다.</p>
          </StatusNotice>
        ) : (
          <StatusNotice tone="error" title="홈 화면 내용을 불러오지 못했습니다">
            <p>페이지를 새로고침해 다시 시도하세요.</p>
          </StatusNotice>
        )}
      </PageMain>
    );
  }

  return (
    <PageMain eyebrow={EYEBROW} title={TITLE} adminWords>
      <div className="ds-he-intro">
        <p className="ds-muted">저장한 값은 공개 홈의 첫 화면과 도전 수치 구역에 바로 반영됩니다.</p>
        <a className="ds-button ds-button--secondary ds-he-home-link" href="/" target="_blank" rel="noopener noreferrer">
          공개 홈 보기 <span aria-hidden="true">↗</span><span className="ds-visually-hidden">(새 창)</span>
        </a>
      </div>
      {notice ? (
        <div className="ds-he-msgs"><StatusNotice tone="info" title={notice} announce>{null}</StatusNotice></div>
      ) : null}
      <HomeContentForm key={result.data.version} data={result.data} action={saveHomeContentAction} />
    </PageMain>
  );
}
