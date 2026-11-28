import Link from 'next/link';
import { formatKoreanDate } from '@/lib/content/metadata';
import { safeReturnTo } from '@/lib/domain/input';
import type { LatestStoriesData, LatestStory, LatestStorySource } from '@/server/public-feed/latest-stories';

/**
 * HOME-06 "최신 이야기"(홈, 채널별 공개 글 그리드 바로 앞).
 * 근거
 * - 작업 HOME-06-HOME-WIRE-20261128(계획 7·배정 22), D2: 기존 채널 그리드는 그대로 두고 그 앞에 둔다.
 * - Design HOME-A-DESIGN-20261122 §4.4(상태 표), HOME-06-NOTICE-COPY-20261128(안내 문구), HOME-06-LATEST-STORIES-CSS-20261128(ds-latest*)
 * - Backend 정식 자료 형식 `@/server/public-feed/latest-stories`(형식만 가져온다. 이 파일은 서버 모듈을 실행하지 않는다)
 * 규칙
 * - 카드는 출처 꼬리표 · 게시일(KST) · 제목 · 원문/글 읽기 링크뿐이다. 발췌는 없다.
 * - 상태 안내는 서버 렌더 고정 글이다. live region(role="status")을 두지 않는다(H04).
 * - 서버가 중복 제거·순서·소유자 확인을 한다. 여기는 형식이 깨진 항목을 숨기는 방어선이다.
 * - 블로그는 승인 전(blogProfileUrl null)이라 바로가기·카드가 없다. Threads·Instagram 계정 링크는 승인 전이라 두지 않는다.
 */

export const LATEST_LIMIT = 3;
/** 승인 블로그 글 주소 접두(plan awr7305). 다른 블로그 글은 숨긴다. */
export const NAVER_BLOG_ITEM_PREFIX = 'https://blog.naver.com/awr7305/';
const SOURCE_LABEL: Record<LatestStorySource, string> = { naver_blog: '네이버 블로그', site_story: '작심천일 이야기' };

const isHttps = (u: unknown): u is string => {
  if (typeof u !== 'string') return false;
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};
const isStoryPath = (u: string) => u.startsWith('/stories/') && safeReturnTo(u, '') === u;

function urlOk(s: LatestStory, blogApproved: boolean, storiesOk: boolean): boolean {
  if (typeof s.url !== 'string') return false;
  if (s.source === 'site_story') return storiesOk && isStoryPath(s.url);
  if (s.source === 'naver_blog') return blogApproved && isHttps(s.url) && s.url.startsWith(NAVER_BLOG_ITEM_PREFIX);
  return false;
}

/** 표현 단계 방어선: 형식·주소·날짜가 틀린 항목, 미래 글, 같은 id·주소 중복을 숨기고 최신순 최대 3개. */
export function visibleStories(data: LatestStoriesData, now: Date = new Date()): LatestStory[] {
  const blogApproved = isHttps(data.blogProfileUrl);
  const storiesOk = data.stories === 'ok';
  const seenId = new Set<string>();
  const seenUrl = new Set<string>();
  const out: { s: LatestStory; t: number }[] = [];
  for (const s of data.items) {
    if (!s || typeof s.id !== 'string' || s.id === '' || typeof s.title !== 'string' || s.title.trim() === '') continue;
    if (!urlOk(s, blogApproved, storiesOk)) continue;
    const t = Date.parse(s.publishedAt);
    if (Number.isNaN(t) || t > now.getTime()) continue;
    if (seenId.has(s.id) || seenUrl.has(s.url)) continue;
    seenId.add(s.id);
    seenUrl.add(s.url);
    out.push({ s, t });
  }
  // 서버와 같은 순서: 게시 시각 내림차순 → 같은 시각이면 site_story 먼저 → id 오름차순.
  const rank = (s: LatestStory) => (s.source === 'site_story' ? 0 : 1);
  return out
    .sort((a, b) => b.t - a.t || rank(a.s) - rank(b.s) || (a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0))
    .slice(0, LATEST_LIMIT)
    .map((x) => x.s);
}

/** "2026. 11. 28. 09:05" — KST 분 단위. 형식이 틀리면 null. */
export function formatKstMinute(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const p = (k: string) => parts.find((x) => x.type === k)?.value ?? '';
  return `${p('year')}. ${p('month')}. ${p('day')}. ${p('hour')}:${p('minute')}`;
}

const BLOG_ERROR = '지금은 블로그 글 목록을 불러오지 못했습니다. 글이 없다는 뜻은 아닙니다.';
const STORIES_ERROR = '지금은 작심천일 이야기 목록을 불러오지 못했습니다. 글이 없다는 뜻은 아닙니다.';

/** 블로그 상태 안내 줄(Design §4.4 표·HOME-06-NOTICE-COPY). 블로그 주소 미승인이 가장 먼저다. */
export function blogNotice(data: LatestStoriesData): { text: string; small: boolean } {
  if (!isHttps(data.blogProfileUrl)) return { text: '공식 블로그 주소는 확인 후 안내합니다.', small: false };
  const b = data.blog;
  if (b.kind === 'not_configured') return { text: '블로그 글 목록 연결을 준비하고 있습니다.', small: false };
  if (b.kind === 'error') return { text: BLOG_ERROR, small: false };
  const at = formatKstMinute(b.fetchedAt);
  if (b.kind === 'stale') {
    if (!at) return { text: BLOG_ERROR, small: false };
    return b.hasPosts
      ? { text: `블로그 목록을 지금 새로 불러오지 못해 ${at} KST 기준 목록을 보여 드립니다.`, small: false }
      : { text: `블로그 목록을 지금 새로 불러오지 못했습니다. ${at} KST에 확인했을 때는 공개된 글이 없었습니다.`, small: false };
  }
  if (!b.hasPosts) return { text: '아직 블로그에 공개된 글이 없습니다.', small: false };
  return at ? { text: `최종 갱신 ${at} KST`, small: true } : { text: '', small: true };
}

function StoryCard({ story }: { story: LatestStory }) {
  const label = SOURCE_LABEL[story.source];
  const date = formatKoreanDate(story.publishedAt);
  const titleId = `latest-${story.source}-${story.id}-title`;
  const title = story.title.trim();
  return (
    <li className="ds-post-card">
      <article aria-labelledby={titleId}>
        {/* H05: 구분자만 aria-hidden, 공백은 밖에 둔다. */}
        <p className="ds-post-meta">
          <span>{label}</span>
          {date ? <>{' '}<span aria-hidden="true">·</span>{' '}<time dateTime={story.publishedAt}>{date}</time></> : null}
        </p>
        <h3 id={titleId}>{title}</h3>
        {story.source === 'naver_blog' ? (
          <a className="ds-text-link" href={story.url} target="_blank" rel="noopener noreferrer">
            블로그 원문 보기
            <span className="ds-visually-hidden">: {title} (새 창에서 열림)</span>
            <span aria-hidden="true">↗</span>
          </a>
        ) : (
          <Link className="ds-text-link" href={story.url}>
            글 읽기
            <span className="ds-visually-hidden">: {title}</span>
            <span aria-hidden="true">→</span>
          </Link>
        )}
      </article>
    </li>
  );
}

export function LatestStories({ data, now = new Date() }: { data: LatestStoriesData; now?: Date }) {
  const stories = visibleStories(data, now);
  const notice = blogNotice(data);
  const blogUrl = isHttps(data.blogProfileUrl) ? data.blogProfileUrl : null;
  const showAll = data.hasPublishedStories === true;

  return (
    <section className="ds-section ds-container ds-latest" aria-labelledby="latest-title">
      <h2 id="latest-title">최신 이야기</h2>
      <p className="ds-section-intro">블로그와 일지에 남긴 최근 글입니다.</p>
      {stories.length > 0 ? (
        <ul className="ds-post-list">
          {stories.map((s) => <StoryCard key={`${s.source}-${s.id}`} story={s} />)}
        </ul>
      ) : null}
      {/* 이야기 읽기 실패 안내는 카드 아래·블로그 안내 앞(HOME-06-NOTICE-COPY). */}
      {data.stories === 'error' ? <p className="ds-muted">{STORIES_ERROR}</p> : null}
      {notice.text ? <p className={notice.small ? 'ds-muted ds-latest-updated' : 'ds-muted'}>{notice.text}</p> : null}
      {blogUrl || showAll ? (
        <p className="ds-latest-links">
          {blogUrl ? (
            <a className="ds-text-link" href={blogUrl} target="_blank" rel="noopener noreferrer">
              블로그에서 더 보기<span className="ds-visually-hidden"> (새 창에서 열림)</span> <span aria-hidden="true">↗</span>
            </a>
          ) : null}
          {blogUrl && showAll ? ' ' : null}
          {showAll ? <Link className="ds-text-link" href="/stories">이야기 전체 보기 <span aria-hidden="true">→</span></Link> : null}
        </p>
      ) : null}
      {/* Design L5: 좁은 폭에서 "Threads·Instagram"이 끊기지 않게 가운뎃점 뒤에 줄바꿈 자리를 둔다. 계정 링크는 승인 전이라 두지 않는다. */}
      <p className="ds-muted">Threads·<wbr />Instagram 소식은 공식 계정이 확인되면 이곳에 연결합니다.</p>
    </section>
  );
}
