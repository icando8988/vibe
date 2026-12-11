import { ProjectHome } from "../components/project-home";
import { PUBLIC_CHANNEL_ORDER, type PublicChannelFeed, type PublicChannelUnavailable } from "../components/public-channel-feed";
import { getPublicChannelFeeds } from "@/server/public-feed";
import { getLatestStories, type LatestStoriesData } from "@/server/public-feed/latest-stories";
import { getTrainingPublicSource } from "@/server/public-feed/training-source";
import { trainingCardView } from "@/lib/content/training-card-view";
import type { TrainingCardView } from "../components/training-card";
import { getStravaPublic } from "@/server/public-feed/strava-public-source";
import { toHomeStravaData } from "@/lib/content/strava-public";
import type { HomeStravaData } from "../components/home-strava";
import { getHomeContent } from "@/server/public-feed/home-content-source";
import { HOME_CONTENT_DEFAULTS, type HomeContent } from "@/lib/content/home-content";
import { getTrainingSheetDistance } from "@/server/public-feed/training-sheet-source";
import type { TrainingSheetDistance } from "@/lib/content/training-sheet-distance";

/**
 * 홈(Server Component) — FE-HOME-PUBLIC-FEED-085.
 * - getPublicChannelFeeds()는 server-only 모듈이라 이 서버 컴포넌트에서만 호출한다. service_role 키·DB 클라이언트는 서버에 남고,
 *   ProjectHome·PublicChannelFeedGrid(둘 다 클라이언트 컴포넌트 아님)에는 공개 DTO(PublicChannelFeed)만 넘어가 HTML로 렌더된다.
 * - status가 ok가 아니면(not_configured·schema_missing·error·예외) 세 채널을 "불러오지 못함"으로 표시한다. 정상 0건과 구분한다.
 * - ok여도 availability가 unsupported인 채널은 "연동 준비 중"으로 표시한다(FE-086).
 * - 공개 자격 판정(published·승인·public_ok·증거·허용 호스트)은 Backend가 한다. 여기서는 결과를 그대로 전달하고 fixture를 넣지 않는다.
 */
// 게시 확인 시각·승인 철회를 요청 시점에 반영하고, 빌드 시점에 서버 키로 조회하지 않도록 동적 렌더.
export const dynamic = "force-dynamic";

async function loadChannelFeeds(): Promise<readonly PublicChannelFeed[]> {
  let reason: PublicChannelUnavailable;
  try {
    const result = await getPublicChannelFeeds();
    if (result.status === "ok") {
      // 서버가 미지원(unsupported)으로 표시한 채널은 정상 0건과 구분해 "연동 준비 중"으로 넘긴다(FE-086). availability가 posts보다 우선.
      const { feeds, availability } = result.data;
      return feeds.map((f) => (availability[f.channel] === "unsupported" ? { ...f, posts: [], unavailable: "unsupported" as const } : f));
    }
    reason = result.status === "not_configured" ? "not_configured" : "error";
  } catch {
    reason = "error";
  }
  return PUBLIC_CHANNEL_ORDER.map((channel) => ({ channel, posts: [], unavailable: reason }));
}

/**
 * HOME-06 최신 이야기 — getLatestStories()(server-only, 1단계: 사이트 안 이야기만·블로그 not_configured)의 공개 DTO를 그대로 넘긴다.
 * 로더는 이야기 읽기 실패를 stories: "error"로 돌려준다. 그래도 예외가 나면 같은 모양의 실패 값으로 바꾼다(블로그는 꺼진 상태 유지).
 */
async function loadLatestStories(): Promise<LatestStoriesData> {
  try {
    return await getLatestStories();
  } catch {
    return { items: [], blog: { kind: "not_configured" }, blogProfileUrl: null, stories: "error", hasPublishedStories: false };
  }
}

/**
 * HOME-08 훈련 기록 카드 — getTrainingPublicSource()(server-only, B2)가 주는 승인 7개 필드(r2)만 받아 카드 화면 자료로 바꾼다.
 * 승인본 없음·공개 중단·연결 없음·오류는 모두 null이고, 그러면 훈련 구역을 그리지 않는다(다른 구역은 그대로).
 * 출처 꼬리표는 짧은 표기 "관리자 입력 기록"(Q6), 오늘 기록이 없으면 "확인 중"(Q4). 판정 시각은 요청 시각이다.
 */
async function loadTrainingCard(): Promise<TrainingCardView | null> {
  try {
    return trainingCardView(await getTrainingPublicSource(), new Date());
  } catch {
    return null;
  }
}

/**
 * HOME-STRAVA 최근 7일 공개 기록 — getStravaPublic()(server-only, 공개 키·anon)이 주는 계약 r2 값만 화면 입력으로 옮긴다.
 * 공개 스위치 꺼짐·연결 없음·재연결 필요·관리자 자격 없음·공개 활동 없음·오류는 모두 null이고 구역을 그리지 않는다.
 */
async function loadStrava(): Promise<HomeStravaData | null> {
  try {
    return toHomeStravaData(await getStravaPublic());
  } catch {
    return null;
  }
}

/**
 * HOME-CONTENT r1 홈 첫 화면 글·도전 수치 — getHomeContent()(server-only, 공개 키·anon)는 실패하지 않고 읽지 못하면 기본값을 준다.
 * 그래도 예외가 나면 기본값(지금 홈과 같음)으로 그린다.
 */
async function loadHomeContentSafe(): Promise<HomeContent> {
  try {
    return await getHomeContent();
  } catch {
    return HOME_CONTENT_DEFAULTS;
  }
}

/**
 * 홈 훈련 누적 거리(구글 시트, 계약 BE-TRAINING-SHEET-DISTANCE r1) — getTrainingSheetDistance()(server-only)는 { totalMeters } 또는 null을 주고 예외를 던지지 않는다.
 * 그래도 예외가 나면 null이고, 그러면 '출항 전 · 천 일 훈련' 묶음은 예전처럼 목표 거리 한 칸만 그린다.
 */
async function loadTrainingSheetDistance(): Promise<TrainingSheetDistance | null> {
  try {
    return await getTrainingSheetDistance();
  } catch {
    return null;
  }
}

// ProjectHome이 자체 main#main-content와 h1을 포함한다. 추가 main으로 감싸지 않는다.
export default async function HomePage() {
  const [channelFeeds, latestStories, trainingCard, strava, content, trainingSheet] = await Promise.all([loadChannelFeeds(), loadLatestStories(), loadTrainingCard(), loadStrava(), loadHomeContentSafe(), loadTrainingSheetDistance()]);
  return <ProjectHome channelFeeds={channelFeeds} latestStories={latestStories} training={trainingCard ? { card: trainingCard } : null} strava={strava} content={content} trainingSheet={trainingSheet} />;
}
