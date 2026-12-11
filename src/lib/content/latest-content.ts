/**
 * 최신콘텐츠(/latest-content) 공개 DTO — BE-LATEST-CONTENT-CONTRACT-20261211(Codex-master msg_54d6d076ff6e·msg_ca40fe7cb32e).
 * 다섯 채널의 실제 공개 글만, 발행(확인) 시각 최신순. 내부 id·계정·오류는 담지 않는다.
 * 서버 진입점은 src/server/public-feed/latest-content.ts(server-only)의 getLatestContent().
 */
export type LatestContentChannel = "threads" | "instagram" | "naver_blog" | "tistory" | "wordpress";

export const LATEST_CONTENT_CHANNELS: readonly LatestContentChannel[] = ["threads", "instagram", "naver_blog", "tistory", "wordpress"];

export type LatestContentPost = {
  /** 불투명 id(sha256 앞 24 hex). 같은 공개 주소는 같은 값 */
  id: string;
  channel: LatestContentChannel;
  /** 보이는 글자로 정리한 제목. 없으면 null(쓰레드·인스타는 보통 null) */
  title: string | null;
  /** 글자만 남긴 요약(코드포인트 160자 안, 넘으면 159자 + "…"). 없으면 null */
  summary: string | null;
  /** 그 채널의 실제 공개 글 주소(https, 채널 허용 호스트) */
  url: string;
  /** UTC ISO. 현재 이하 */
  publishedAt: string;
};

export type LatestContentChannelState =
  | { state: "ok"; count: number }
  | { state: "error" }
  | { state: "not_configured" };

export type LatestContentData = {
  /**
   * 다섯 채널 통합, publishedAt 최신순(같으면 id). 채널마다 최신 LATEST_CONTENT_PER_CHANNEL개까지 모두 담고 합친 목록은 자르지 않는다
   * (최대 5 × 12 = 60). 그래서 채널 필터는 posts를 channel로 거르기만 하면 되고, ok 채널의 count = 그 채널 글 수와 늘 같다.
   */
  posts: readonly LatestContentPost[];
  channels: Record<LatestContentChannel, LatestContentChannelState>;
};

/** 채널마다 담는 최신 글 수. */
export const LATEST_CONTENT_PER_CHANNEL = 12;

/** 읽기 키가 없거나 예외일 때 화면이 쓰는 모양(모든 채널 같은 상태). */
export function latestContentUnavailable(state: "error" | "not_configured"): LatestContentData {
  const channels = Object.fromEntries(LATEST_CONTENT_CHANNELS.map((c) => [c, { state }])) as Record<LatestContentChannel, LatestContentChannelState>;
  return { posts: [], channels };
}
