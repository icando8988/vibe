import Link from 'next/link';
import { StatusNotice } from './status-notice';
import { LATEST_CONTENT_CHANNELS, type LatestContentChannel, type LatestContentData, type LatestContentPost } from '@/lib/content/latest-content';

/**
 * 최신콘텐츠(/latest-content) "채널별 공개 글" — 다섯 채널 통합 최신순 목록.
 * 근거
 * - Codex-master msg_39770159a540(주인님 지시: 홈의 최신 이야기·채널별 공개 글을 새 화면으로, 상단 메뉴 '최신콘텐츠')
 * - AGY-design DESIGN-PUBLIC-LATEST-CONTENT-20261211(필터 칩·목록 카드·상태 4종·5절 계약 정합)
 * - Claude-back BE-LATEST-CONTENT-CONTRACT r2 / READ R2(채널마다 최신 12개를 모두 담음 → posts를 channel로 거르면 count와 같다)
 * 규칙
 * - 공개 자격 판정은 서버(getLatestContent)가 한다. 여기는 형식이 틀린 항목(채널·주소·시각)을 숨기는 방어선만 둔다. 합성 자료는 시험에서만 쓴다.
 * - 필터는 자바스크립트 없이 주소(?channel=)로 바꾸는 링크다. 선택된 칩은 aria-current.
 * - 상태 안내는 서버가 그리는 고정 글이라 live region을 두지 않는다(StatusNotice 기본값, H04).
 */

export const LATEST_CONTENT_LABEL: Record<LatestContentChannel, string> = {
  threads: '쓰레드',
  instagram: '인스타',
  naver_blog: '네이버 블로그',
  tistory: '티스토리',
  wordpress: '워드프레스',
};

export const LATEST_CONTENT_PATH = '/latest-content';

/** 주소의 channel 값 → 알려진 채널이면 그 채널, 아니면 전체(null). 배열이면 첫 값만. */
export function parseLatestChannel(value: string | string[] | undefined): LatestContentChannel | null {
  const v = Array.isArray(value) ? value[0] : value;
  return (LATEST_CONTENT_CHANNELS as readonly string[]).includes(v ?? '') ? (v as LatestContentChannel) : null;
}

export const filterHref = (channel: LatestContentChannel | null) => (channel ? `${LATEST_CONTENT_PATH}?channel=${channel}#channels` : `${LATEST_CONTENT_PATH}#channels`);

const isHttps = (u: unknown): u is string => {
  if (typeof u !== 'string') return false;
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};

/** 형식 방어선: 알려진 채널·https 주소·지난 시각만, 같은 id는 한 번, 최신순(같으면 id). */
export function visibleLatestPosts(data: LatestContentData, now: Date = new Date()): LatestContentPost[] {
  const seen = new Set<string>();
  const out: { p: LatestContentPost; t: number }[] = [];
  for (const p of data.posts) {
    if (!p || typeof p.id !== 'string' || p.id === '' || seen.has(p.id)) continue;
    if (!(LATEST_CONTENT_CHANNELS as readonly string[]).includes(p.channel) || !isHttps(p.url)) continue;
    const t = Date.parse(p.publishedAt);
    if (Number.isNaN(t) || t > now.getTime()) continue;
    seen.add(p.id);
    out.push({ p, t });
  }
  return out.sort((a, b) => b.t - a.t || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0)).map((x) => x.p);
}

/** "2026.12.11" — KST 날짜. 형식이 틀리면 null. */
export function formatKstDate(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const p = (k: string) => parts.find((x) => x.type === k)?.value ?? '';
  return `${p('year')}.${p('month')}.${p('day')}`;
}

const clean = (s: string | null | undefined) => (typeof s === 'string' && s.trim() !== '' ? s.trim() : null);

/** 카드 제목: 제목 → 없으면 요약(그때 요약 줄은 생략) → 둘 다 없으면 "{채널} 공개 글"(시안 5절). */
export function postHeading(p: Pick<LatestContentPost, 'channel' | 'title' | 'summary'>): { heading: string; excerpt: string | null } {
  const title = clean(p.title);
  const summary = clean(p.summary);
  if (title) return { heading: title, excerpt: summary };
  if (summary) return { heading: summary, excerpt: null };
  return { heading: `${LATEST_CONTENT_LABEL[p.channel]} 공개 글`, excerpt: null };
}

const CHANNEL_LIST = (
  <>
    <span className="ds-nowrap">쓰레드·</span><span className="ds-nowrap">인스타·</span>네이버 <span className="ds-nowrap">블로그·</span><span className="ds-nowrap">티스토리·</span>워드프레스
  </>
);

function PostItem({ post }: { post: LatestContentPost }) {
  const { heading, excerpt } = postHeading(post);
  const label = LATEST_CONTENT_LABEL[post.channel];
  const date = formatKstDate(post.publishedAt);
  return (
    <li className="ds-lc-item">
      <article className="ds-lc-body" aria-label={`${label}: ${heading}`}>
        <p className="ds-lc-meta">
          <span className={`ds-lc-ch ds-lc-ch--${post.channel}`}>{label}</span>
          {date ? <time className="ds-lc-date" dateTime={post.publishedAt}>{date}</time> : null}
        </p>
        <h3 className="ds-lc-title">{heading}</h3>
        {excerpt ? <p className="ds-lc-excerpt">{excerpt}</p> : null}
      </article>
      <a className="ds-lc-link" href={post.url} target="_blank" rel="noopener noreferrer" aria-label={`${label} 원문 보기: ${heading} (새 창)`}>
        원문 보기 <span aria-hidden="true">↗</span>
      </a>
    </li>
  );
}

export function LatestContentFeed({ data, channel = null, now }: { data: LatestContentData; channel?: LatestContentChannel | null; now?: Date }) {
  const states = LATEST_CONTENT_CHANNELS.map((c) => data.channels?.[c]?.state);
  if (states.every((s) => s === 'not_configured')) {
    return (
      <StatusNotice title="공개 콘텐츠 연동을 준비 중입니다">
        <p>{CHANNEL_LIST}에 발행이 확인된 글을 모아 보여 드릴 준비를 하고 있습니다.</p>
      </StatusNotice>
    );
  }
  if (states.every((s) => s === 'error')) {
    return (
      <StatusNotice title="최신콘텐츠를 불러오지 못했습니다" tone="warning">
        <p>일시적인 오류로 목록을 가져오지 못했습니다. 글이 없다는 뜻은 아닙니다. 잠시 뒤 다시 불러와 주세요.</p>
        <p><Link className="ds-text-link" href={filterHref(channel)}>다시 불러오기</Link></p>
      </StatusNotice>
    );
  }

  const all = visibleLatestPosts(data, now);
  if (all.length === 0 && states.every((s) => s === 'ok')) {
    return (
      <StatusNotice title="아직 발행이 확인된 공개 글이 없습니다">
        <p>{CHANNEL_LIST}에 발행이 확인된 글이 올라오면 이곳에 최신순으로 모입니다.</p>
      </StatusNotice>
    );
  }

  const failed = LATEST_CONTENT_CHANNELS.filter((c) => data.channels[c].state === 'error');
  const pending = LATEST_CONTENT_CHANNELS.filter((c) => data.channels[c].state === 'not_configured');
  const posts = channel ? all.filter((p) => p.channel === channel) : all;
  const selectedFailed = channel !== null && failed.includes(channel);
  return (
    <>
      <nav className="ds-lc-filters" aria-label="채널 고르기">
        <Link className="ds-lc-chip" href={filterHref(null)} aria-current={channel === null ? 'true' : undefined}>{`전체 ${all.length}`}</Link>
        {LATEST_CONTENT_CHANNELS.map((c) => (
          <Link key={c} className="ds-lc-chip" href={filterHref(c)} aria-current={channel === c ? 'true' : undefined}>
            {data.channels[c].state === 'ok' ? `${LATEST_CONTENT_LABEL[c]} ${all.filter((p) => p.channel === c).length}` : LATEST_CONTENT_LABEL[c]}
          </Link>
        ))}
      </nav>
      {failed.length > 0 && !selectedFailed ? (
        <p className="ds-lc-partial">일부 채널({failed.map((c) => LATEST_CONTENT_LABEL[c]).join(', ')})을 불러오지 못해 나머지 채널 글만 보여 드립니다.</p>
      ) : null}
      {pending.length > 0 && channel === null ? (
        <p className="ds-lc-partial">일부 채널({pending.map((c) => LATEST_CONTENT_LABEL[c]).join(', ')})은 공개 글 연동을 준비 중입니다.</p>
      ) : null}
      {posts.length > 0 ? (
        <ol className="ds-lc-list">{posts.map((p) => <PostItem key={p.id} post={p} />)}</ol>
      ) : channel !== null && pending.includes(channel) ? (
        <StatusNotice title={`${LATEST_CONTENT_LABEL[channel]} 공개 글 연동을 준비 중입니다`}>
          <p><Link className="ds-text-link" href={filterHref(null)}>전체 보기</Link></p>
        </StatusNotice>
      ) : channel === null ? (
        // 전체 보기에서 0건(연동된 채널은 비었고 나머지는 준비 중·실패): 위 안내 줄이 채널 상태를 알리므로 자기 자신을 가리키는 '전체 보기' 링크는 두지 않는다(운영 12-12 확인).
        <StatusNotice title="아직 발행이 확인된 공개 글이 없습니다">
          <p>발행이 확인된 글이 올라오면 이곳에 최신순으로 모입니다.</p>
        </StatusNotice>
      ) : selectedFailed ? (
        <StatusNotice title={`${LATEST_CONTENT_LABEL[channel]} 글을 불러오지 못했습니다`} tone="warning">
          <p>글이 없다는 뜻은 아닙니다. 잠시 뒤 다시 불러오거나 전체 보기로 다른 채널 글을 확인해 주세요.</p>
          <p><Link className="ds-text-link" href={filterHref(null)}>전체 보기</Link></p>
        </StatusNotice>
      ) : (
        <StatusNotice title="선택한 채널에 아직 발행이 확인된 글이 없습니다">
          <p>전체 보기로 돌아가 다른 채널의 최신 글을 확인해 보세요.</p>
          <p><Link className="ds-text-link" href={filterHref(null)}>전체 보기</Link></p>
        </StatusNotice>
      )}
    </>
  );
}
