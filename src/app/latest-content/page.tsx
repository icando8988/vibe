import type { Metadata } from "next";
import { LatestStories } from "../../components/latest-stories";
import { LatestContentFeed, parseLatestChannel } from "../../components/latest-content-feed";
import { getLatestStories, type LatestStoriesData } from "@/server/public-feed/latest-stories";
import { getLatestContent } from "@/server/public-feed/latest-content";
import { latestContentUnavailable, type LatestContentData } from "@/lib/content/latest-content";

/**
 * 최신콘텐츠(Server Component) — 주인님 지시(홈의 '최신 이야기'·'채널별 공개 글'을 새 화면으로, 상단 메뉴 '최신콘텐츠').
 * - getLatestStories()·getLatestContent()는 server-only라 이 서버 컴포넌트에서만 부른다. 화면 부품에는 공개 DTO만 넘어간다.
 * - 공개 자격 판정(발행 증거·관리자 글·허용 호스트·공개 승인)은 Backend가 한다. 여기서는 결과를 그대로 넘기고 합성 자료를 넣지 않는다.
 * - 두 로더 모두 예외를 실패 모양으로 바꿔, 한쪽 실패가 다른 구역을 막지 않는다.
 */
export const metadata: Metadata = {
  title: "최신콘텐츠",
  description: "작심천일 최신 이야기와 쓰레드·인스타·네이버 블로그·티스토리·워드프레스 공개 글을 최신순으로 모아 보여 줍니다.",
};

// 발행 확인 시각·승인 철회를 요청 시점에 반영하고, 빌드 시점에 서버 키로 조회하지 않도록 동적 렌더.
export const dynamic = "force-dynamic";

async function loadLatestStories(): Promise<LatestStoriesData> {
  try {
    return await getLatestStories();
  } catch {
    return { items: [], blog: { kind: "not_configured" }, blogProfileUrl: null, stories: "error", hasPublishedStories: false };
  }
}

async function loadLatestContent(): Promise<LatestContentData> {
  try {
    return await getLatestContent();
  } catch {
    const unavailable = latestContentUnavailable("not_configured");
    unavailable.channels.naver_blog = { state: "error" };
    return unavailable;
  }
}

export default async function LatestContentPage({ searchParams }: { searchParams?: Promise<{ channel?: string | string[] }> }) {
  const channel = parseLatestChannel((await searchParams)?.channel);
  const [stories, content] = await Promise.all([loadLatestStories(), loadLatestContent()]);
  return (
    <main id="main-content" tabIndex={-1} className="ds-main ds-main--keep-all">
      <section className="ds-section ds-container ds-lc-head" aria-labelledby="latest-content-title">
        <p className="ds-eyebrow">최신콘텐츠</p>
        <h1 id="latest-content-title">최신 이야기와 5채널 공개 글</h1>
        <p className="ds-section-intro">
          발행이 확인된 이야기와 5개 공식 채널(<span className="ds-nowrap">쓰레드·</span><span className="ds-nowrap">인스타·</span>네이버 <span className="ds-nowrap">블로그·</span><span className="ds-nowrap">티스토리·</span>워드프레스)의 공개 글을 최신순으로 모아 보여 드립니다.
        </p>
      </section>

      <LatestStories data={stories} />

      <section id="channels" tabIndex={-1} className="ds-section ds-container ds-lc" aria-labelledby="channels-title">
        <div className="ds-section-heading">
          <div>
            <p className="ds-eyebrow">채널별 공개 글</p>
            <h2 id="channels-title">5채널 최신순 공개 글</h2>
            <p className="ds-section-intro">게시가 확인된 글만 최신순으로 모아 보여 드립니다. 게시가 확인되지 않은 글은 표시하지 않습니다.</p>
          </div>
        </div>
        <LatestContentFeed data={content} channel={channel} />
      </section>
    </main>
  );
}
