import Link from 'next/link';
import { Fragment } from 'react';
import { PublicChannelFeedGrid, type PublicChannelFeed } from './public-channel-feed';
import { HomeDepartureFact } from './home-departure-fact';
import { LatestStories } from './latest-stories';
import { TrainingCard, type TrainingCardView } from './training-card';
import { HomeStrava, buildHomeStravaView, type HomeStravaData } from './home-strava';
import { HOME_CONTENT_DEFAULTS, type HomeContent } from '@/lib/content/home-content';
import type { TrainingSheetDistance } from '@/lib/content/training-sheet-distance';
import type { LatestStoriesData } from '@/server/public-feed/latest-stories';

/**
 * 채널 영역 제목(한 곳에서만 쓴다). 화면 글자와 접근 이름이 모두 이 상수에서 나온다.
 * HOME-CHANNEL-HEADING-ZOOM200: 좁은 폭·확대에서 "Instagram에/서" 끊김을 막으려고 가운뎃점 뒤에 줄바꿈 자리(<wbr>)를 둔다.
 * HOME-CHANNEL-HEADING-AX-A1: <wbr>로 글 조각이 나뉘면 Chrome이 이름에 공백을 넣으므로 aria-label로 원래 문장을 그대로 준다.
 */
const CHANNELS_TITLE = '블로그·Threads·Instagram에서 이야기를 만나세요.';

/** 가운뎃점 뒤마다 <wbr>를 넣는다. 보이는 글자는 입력과 같다. */
function breakAfterDots(text: string) {
  const parts = text.split('·');
  return parts.map((part, i) => (
    <Fragment key={i}>
      {part}
      {i < parts.length - 1 ? <>·<wbr /></> : null}
    </Fragment>
  ));
}

/** 영문 낱말이 든 ASCII 글이면 lang="en"(예: Wonderful_Odyssey, mission). 계약 r1 §1: 표시 규칙은 화면 몫. */
const isEnglish = (s: string) => /^[\x20-\x7e]+$/.test(s) && /[A-Za-z]/.test(s);

/**
 * 홈 큰 제목(HOME-CONTENT r1, 관리자 /admin/home-content에서 고침). 줄마다 span 하나, 줄 사이는 빈칸 하나.
 * 강조 글은 그 글이 처음 나오는 줄의 첫 자리만 감싼다. 기본값이면 예전 마크업과 같다.
 */
function HeroTitle({ lines, accent }: { lines: readonly string[]; accent: string | null }) {
  const at = accent ? lines.findIndex((l) => l.includes(accent)) : -1;
  return (
    <h1 id="home-title">
      {lines.map((line, i) => {
        const k = i === at && accent ? line.indexOf(accent) : -1;
        return (
          <Fragment key={i}>
            {i > 0 ? ' ' : null}
            <span className="ds-hero-photo-line" lang={isEnglish(line) ? 'en' : undefined}>
              {k >= 0 && accent ? <>{line.slice(0, k)}<span className="ds-hero-photo-accent">{accent}</span>{line.slice(k + accent.length)}</> : line}
            </span>
          </Fragment>
        );
      })}
    </h1>
  );
}

/** HOME-08 홈 훈련 기록 문구. 주인님 2026-12-02 승인 1안 그대로(마침표 포함). Design msg_ce1d97cb638d
 *  12-11(Codex-master msg_90df735d82b2): 따로 있던 훈련 구역을 없애고 '출항 전 · 천 일 훈련' 묶음 안 카드 바로 위 한 줄 글로 둔다(제목 아님). */
export const HOME_TRAINING_TITLE = '작심천일, 하루 38.5km씩 쌓아 갑니다.';

/** HOME-08 홈 훈련 기록 값(page가 공개 기록을 화면용으로 바꿔 넘김). 카드만 받는다. */
export type HomeTrainingData = { card: TrainingCardView | null };

/**
 * HOME-08 훈련 기록 카드 자리(12-11 Codex-master msg_90df735d82b2, 주인님 표시 위치): 도전 수치 구역의 '출항 전 · 천 일 훈련' 묶음 안,
 * 훈련 목표 거리 아래. 승인 문구 한 줄 + 카드(h4 "훈련 기록"). 카드가 null이면 아무것도 그리지 않고 묶음은 목표 수치만 남는다.
 * 예전의 따로 있던 훈련 구역(h2)은 같은 내용이 두 번 나오지 않게 없앴다. 공개 값·상태별 표시는 TrainingCard 그대로다.
 */
export function HomeTrainingInGroup({ card }: HomeTrainingData) {
  if (!card) return null;
  return (
    <div className="ds-metric-train">
      <p className="ds-metric-train-lead">{HOME_TRAINING_TITLE}</p>
      <TrainingCard card={card} titleId="home-training-card-title" headingLevel={4} />
    </div>
  );
}

/**
 * HOME-03 도전 수치(주인님 공개 승인 2026-12-02 "공개해", Master task_ff75fdbc2575).
 * 마크업은 Design HOME-03 r1·r2와 HOME-WORDBREAK-METRICS-20261129 반영안 그대로다.
 * 글·숫자는 홈 콘텐츠(HOME-CONTENT r1) metrics 값에서 읽는다(관리자 /admin/home-content, 없으면 HOME_CONTENT_DEFAULTS = 예전 상수와 같은 값).
 * 목표 거리는 하루 거리 × 일수(서버 계산값 trainingGoalMeters). 예상 기간은 확인 전이라 [추정] 꼬리표로만 보인다.
 */
const METRIC_KIND_LABEL = { goal: '목표', actual: '실적', plan: '계획', estimate: '추정' } as const;
const nf = new Intl.NumberFormat('ko-KR');
/** 구글 시트 누적 거리는 시트 값(km, 소수 둘째 자리)의 정밀도를 살려 소수 둘째 자리까지(Codex-master msg_8d2ff96c122d). 4,942,270m → "4,942.27", 0 → "0". */
const sheetKmFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });

/**
 * 누적 훈련 거리 칸에 쓸 km 값. 계약(BE-TRAINING-SHEET-DISTANCE r1)은 { totalMeters: 정수 미터 } 또는 null이다.
 * 0 이상 안전 정수만 받고, null·모양이 다른 값이면 null(칸을 그리지 않음). 0은 "0km"로 그리고 출처 글도 같다(Codex-master msg_b6e5a351750f, 백엔드 R2가 0 보존).
 */
export function sheetKmOf(v: TrainingSheetDistance | null | undefined): number | null {
  const m = v?.totalMeters;
  return typeof m === 'number' && Number.isSafeInteger(m) && m >= 0 ? m / 1000 : null;
}

/** HOME-03 수치 한 칸. 단위 글자는 낭독에서 감추고("km"를 "케이엠"으로 읽지 않게) 숨은 글로 읽을 이름을 준다. 꼬리표는 값과 같은 dd 안에 둬 한 값으로 읽힌다. */
function HomeMetric({ label, value, unit, unitSpoken = unit, pre, kind, note }: { label: string; value: string; unit: string; unitSpoken?: string; pre?: string; kind: keyof typeof METRIC_KIND_LABEL; note?: string }) {
  return (
    <div className="ds-metric">
      <dt>{label}</dt>
      <dd className="ds-metric-dd">
        <span className="ds-metric-value">{pre ? <small className="ds-metric-pre">{pre}</small> : null}{value}<small aria-hidden="true">{unit}</small><span className="ds-visually-hidden">{unitSpoken}</span></span>
        <span className={`ds-metric-kind ds-metric-kind--${kind}`}><span className="ds-visually-hidden">, </span>{METRIC_KIND_LABEL[kind]}</span>
      </dd>
      {note ? <dd className="ds-metric-note">{note}</dd> : null}
    </div>
  );
}

/**
 * HOME-03 홈 도전 수치 구역. 훈련 목표(출항 전)와 여정 계획(출항 뒤)을 다른 묶음에 둬 두 거리를 섞지 않는다. 훈련 기록 카드는 출항 전 묶음 안. Strava 최근 7일 기록은 출처 줄 아래(HOME-STRAVA, 공개 값이 없으면 없음).
 * 누적 훈련 거리(12-11 Codex-master msg_aa2e7a9bd490·msg_8d2ff96c122d, AGY DESIGN-HOME-TRAINING-SHEET-METRIC-20261211): 구글 시트 누적 거리(km) 숫자 하나를
 * 훈련 목표 거리 오른쪽 칸에 '실적'으로 둔다. 0은 그대로 보이고, 값이 비었거나 조회에 실패하면(null) 칸을 그리지 않아 예전 한 칸 배치 그대로다. 일차·진행률은 넣지 않는다.
 * 훈련 기록 카드와 Strava 계산은 이 값과 잇지 않는다.
 */
export function HomeMetrics({ trainingCard = null, strava = null, metrics: m = HOME_CONTENT_DEFAULTS.metrics, trainingSheet = null }: { trainingCard?: TrainingCardView | null; strava?: HomeStravaData | null; metrics?: HomeContent['metrics']; trainingSheet?: TrainingSheetDistance | null } = {}) {
  const sheetKm = sheetKmOf(trainingSheet);
  return (
    <section className="ds-section ds-container" aria-labelledby="metrics-title">
      <p className="ds-eyebrow">{m.eyebrow}</p>
      <h2 id="metrics-title">{m.title}</h2>
      <div className="ds-metrics">
        <section className="ds-metric-group ds-metric-group--training" aria-labelledby="metrics-training">
          <h3 id="metrics-training">출항 전{'\u00a0'}· 천 일 훈련</h3>
          <dl className="ds-metric-list">
            <HomeMetric label="훈련 목표 거리" value={nf.format(m.trainingGoalMeters / 1000)} unit="km" unitSpoken="킬로미터" kind="goal" note={`하루 ${nf.format(m.trainingDailyMeters / 1000)}km × ${nf.format(m.trainingDays)}일`} />
            {sheetKm !== null ? <HomeMetric label="누적 훈련 거리" value={sheetKmFormat.format(sheetKm)} unit="km" unitSpoken="킬로미터" kind="actual" note="구글 시트 누적 기록" /> : null}
          </dl>
          <HomeTrainingInGroup card={trainingCard} />
        </section>
        <section className="ds-metric-group ds-metric-group--journey" aria-labelledby="metrics-journey">
          <h3 id="metrics-journey">출항 뒤{'\u00a0'}· 세계일주</h3>
          <dl className="ds-metric-list">
            <HomeMetric label="여정 계획 거리" value={nf.format(m.journeyPlanKm)} unit="km" unitSpoken="킬로미터" kind="plan" note={`${m.journeyPlanScopeLabel} 계획 합계`} />
            <HomeMetric label="나눠 달릴 구간" value={nf.format(m.journeySegments)} unit="개" kind="plan" />
            <HomeMetric label="예상 기간" pre="약" value={nf.format(m.journeyDaysEstimate)} unit="일" kind="estimate" />
          </dl>
        </section>
      </div>
      <HomeStrava view={buildHomeStravaView(strava)} />
    </section>
  );
}

/**
 * DESIGN-CHANNELS-HOME-082: 홈은 공개 채널 콘텐츠 중심으로 구성한다.
 * channelFeeds는 서버가 외부 게시 확인 항목만 담아 넘긴다(계약은 public-channel-feed.tsx).
 * 넘기지 않으면 세 채널 모두 빈 상태로 보인다 — 개발용 fixture를 기본값으로 두지 않는다.
 * HOME-06: latestStories는 page가 getLatestStories() 결과(서버 판정 공개 DTO)를 넘긴다. 넘기지 않으면(null) 최신 이야기 영역을 그리지 않는다.
 * HOME-08: training은 공개된 본인 기록을 화면용으로 바꾼 값이다. 공개본이 없으면 page가 null을 넘기고 출항 전 묶음에 카드가 없다.
 * HOME-CONTENT r1: content는 page가 getHomeContent() 결과(실패하면 기본값)를 넘긴다. 첫 화면 글·출항일과 도전 수치를 이 값으로 그린다.
 */
export function ProjectHome({ channelFeeds = [], latestStories = null, training = null, strava = null, content = HOME_CONTENT_DEFAULTS, trainingSheet = null }: { channelFeeds?: readonly PublicChannelFeed[]; latestStories?: LatestStoriesData | null; training?: HomeTrainingData | null; strava?: HomeStravaData | null; content?: HomeContent; trainingSheet?: TrainingSheetDistance | null }) {
  const hero = content.hero;
  return (
    <main id="main-content" tabIndex={-1} className="ds-main ds-main--keep-all">
      {/* FRONT-HOME-HERO-B(12-10, 주인님 B안 확정·큰 문구 변경, Design DESIGN-HOME-HERO-PORTRAIT-PROTO R3): 바탕 사진을 빼고 글 옆 액자 사진 두 장(굽은 산길 크게, 상생의 손 작게).
          인물 사진은 내용 사진이라 alt를 쓴다. 사진 위 글 없음(DEC-IMAGE-NO-CAPTION). 첫 화면이라 lazy 없이 큰 사진만 fetchPriority. 원본은 D:/PDS/Photo 보존, 가공본만 public에. */}
      <section className="ds-hero ds-hero--photo ds-hero--portrait" aria-labelledby="home-title">
        <div className="ds-container ds-hero-portrait-grid">
          <div className="ds-hero-photo-copy">
            <p className="ds-hero-photo-kicker" lang={isEnglish(hero.eyebrow) ? 'en' : undefined}>{hero.eyebrow}</p>
            <HeroTitle lines={hero.titleLines} accent={hero.titleAccent} />
            <p className="ds-lead">{breakAfterDots(hero.lead)}</p>
            <dl className="ds-hero-photo-facts">
              <HomeDepartureFact departureDate={hero.departureDate} label={hero.departureLabel} />
            </dl>
            <div className="ds-actions">
              <a className="ds-button ds-button--primary" href="#channels">채널별 공개 글 보기 <span aria-hidden="true">↓</span></a>
              <Link className="ds-button ds-button--secondary" href="/about">도전 이야기 읽기 <span aria-hidden="true">→</span></Link>
            </div>
            {hero.note ? <p className="ds-hero-note">{hero.note}</p> : null}
          </div>
          <figure className="ds-hero-portrait-figure ds-hero-portrait-figure--wide">
            <picture className="ds-hero-portrait-main">
              <source type="image/webp" srcSet="/images/home/home-hero-portrait-road-sm.webp 960w, /images/home/home-hero-portrait-road.webp 1920w" sizes="(max-width: 700px) calc(100vw - 4.5rem), 34rem" />
              <img src="/images/home/home-hero-portrait-road.jpg" srcSet="/images/home/home-hero-portrait-road-sm.jpg 960w, /images/home/home-hero-portrait-road.jpg 1920w" sizes="(max-width: 700px) calc(100vw - 4.5rem), 34rem" alt="파란 자전거 길 선을 따라 굽은 산길을 달리는 짐 자전거 뒷모습" width={1920} height={1000} fetchPriority="high" decoding="async" />
            </picture>
            <picture className="ds-hero-portrait-sub">
              <source type="image/webp" srcSet="/images/home/home-hero-portrait-hand-sm.webp 600w, /images/home/home-hero-portrait-hand.webp 1200w" sizes="(max-width: 700px) 40vw, 12rem" />
              <img src="/images/home/home-hero-portrait-hand.jpg" srcSet="/images/home/home-hero-portrait-hand-sm.jpg 600w, /images/home/home-hero-portrait-hand.jpg 1200w" sizes="(max-width: 700px) 40vw, 12rem" alt="호미곶 상생의 손 조형물 앞에서 손바닥으로 조형물을 가리키는 자전거 차림의 원더풀" width={1200} height={1500} decoding="async" />
            </picture>
          </figure>
        </div>
      </section>

      {/* HOME-03: 도전 수치(첫 화면 바로 아래, 최신 이야기 앞). HOME-08 훈련 기록 카드는 이 구역의 출항 전 묶음 안(12-11), 값이 없으면 카드 생략. */}
      <HomeMetrics trainingCard={training?.card ?? null} strava={strava} metrics={content.metrics} trainingSheet={trainingSheet} />

      {/* HOME-06 D2: 최신 이야기는 기존 채널별 공개 글 그리드 바로 앞에 둔다(그리드·기존 자료 경로 유지). */}
      {latestStories ? <LatestStories data={latestStories} /> : null}

      <section id="channels" tabIndex={-1} className="ds-section ds-container" aria-labelledby="channels-title">
        <div className="ds-section-heading">
          <div>
            <p className="ds-eyebrow">채널별 공개 글</p>
            <h2 id="channels-title" aria-label={CHANNELS_TITLE}>{breakAfterDots(CHANNELS_TITLE)}</h2>
            <p className="ds-section-intro">게시가 확인된 글만 모아 보여드리고, 아직 준비 중인 채널은 그 상태를 칸마다 안내합니다. 게시가 확인되지 않은 글은 표시하지 않습니다.</p>
          </div>
        </div>
        <PublicChannelFeedGrid feeds={channelFeeds} />
      </section>

      <figure className="ds-photo-band">
        <picture>
          <source srcSet="/images/home/home-band-steppe.webp" type="image/webp" />
          <img src="/images/home/home-band-steppe.jpg" alt="" width={1920} height={275} loading="lazy" decoding="async" />
        </picture>
        <figcaption>
          <span className="ds-photo-band-title">길 위에서 만날 풍경을 상상하며 준비합니다.</span>
        </figcaption>
      </figure>
    </main>
  );
}
