import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { parseLatestChannel } from "@/components/latest-content-feed";
import { getLatestContentAdmin } from "@/server/latest-content/admin";
import { PageMain } from "../../_components/page-main";
import { setLatestContentVisibilityAction } from "./actions";
import { LatestContentAdminList } from "./_view/latest-content-admin-list";
import { firstParam as first, parseHiddenPage } from "./_view/latest-content-admin-params";

/**
 * 최신콘텐츠 노출 관리(LATEST-CONTENT R4, Codex-master msg_d05a703826d3). 시안 DESIGN-ADMIN-LATEST-CONTENT-20261211 R2(AGY-design).
 * 주인님 결정(12-11): 발행이 확인된 글은 /latest-content에 자동으로 보이고, 이 화면에서는 노출 상태 확인·노출 중지·다시 노출만 한다.
 * 관리자 확인과 조회는 Backend getLatestContentAdmin()(승인 관리자 + DB 함수 재확인), 변경은 서버 동작 setLatestContentVisibilityAction 하나.
 * 이 화면은 DB·서비스 키를 직접 쓰지 않는다. ?channel=(채널)·?hidden=1(중지됨만)은 목록 거르기, ?channel=…&hiddenPage=n은 오래된 중지 글 쪽 넘김(계약 r4).
 */
export const metadata: Metadata = { title: "최신콘텐츠 노출 관리", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "최신콘텐츠 노출 관리";
const EYEBROW = "공개 홈 관리";

export default async function AdminLatestContentPage({ searchParams }: { searchParams: Promise<{ channel?: string | string[]; hidden?: string | string[]; hiddenPage?: string | string[] }> }) {
  const params = await searchParams;
  const channel = parseLatestChannel(params.channel);
  const hiddenOnly = first(params.hidden) === "1";
  const page = parseHiddenPage(params.hiddenPage);
  // 쪽 넘김(계약 r4 6절): 채널과 쪽 번호가 둘 다 맞을 때만. 아니면 첫 응답.
  const result = await getLatestContentAdmin(channel && page ? { channel, hiddenPage: page } : undefined);

  if (result.status !== "ok") {
    return (
      <PageMain eyebrow={EYEBROW} title={TITLE} adminWords>
        {result.status === "denied" ? (
          <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
            <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo: "/admin/latest-content" } }}>로그인</Link>
          </StatusNotice>
        ) : result.status === "not_ready" ? (
          <StatusNotice tone="warning" title="저장소 연결이 아직 준비되지 않았습니다">
            <p>연결 설정이 끝나면 이 화면을 쓸 수 있습니다.</p>
          </StatusNotice>
        ) : (
          <StatusNotice tone="error" title="발행 확인 글 목록을 불러오지 못했습니다">
            <p>페이지를 새로고침해 다시 확인해 주세요.</p>
          </StatusNotice>
        )}
      </PageMain>
    );
  }

  return (
    <PageMain eyebrow={EYEBROW} title={TITLE} adminWords>
      <div className="ds-he-intro">
        <p className="ds-muted">5개 공식 채널에서 발행이 확인된 글은 최신콘텐츠 화면에 자동으로 보입니다. 숨기고 싶은 글만 하나씩 노출을 중지하거나 다시 노출할 수 있습니다.</p>
        <a className="ds-button ds-button--secondary ds-he-home-link" href="/latest-content" target="_blank" rel="noopener noreferrer">
          최신콘텐츠 보기 <span aria-hidden="true">↗</span><span className="ds-visually-hidden">(새 창)</span>
        </a>
      </div>
      <LatestContentAdminList data={result.data} channel={channel} hiddenOnly={hiddenOnly} action={setLatestContentVisibilityAction} />
    </PageMain>
  );
}
