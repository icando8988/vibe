// 바뀐 점: 수집 방식에 "news"(구글 뉴스 분야별 화제, 네이버 랭킹 대신) 추가, 기본 분류를 워드프레스·구글 블로그용으로, 견본 글감은 넣지 않음.
import type { SourceBundle } from "./sourceBundle";

export type CollectMethod = "http" | "rss" | "news" | "perplexity" | "shorts" | "memo";

export interface BlogViralCandidate {
  id: string;
  method: CollectMethod;
  source?: SourceBundle;
  source_urls?: string[];
  revision?: string;
  /** 이 글감을 모은 블로그 프로그램(공용 표 source_slug) */
  source_slug?: string;
  source_input: string;
  title: string;
  content: string;
  source_text?: string; // 요약 전 원문(최대 4,000자) — 생성 때 사실 근거
  category: string;
  keywords: string[];
  angle?: string;
  status: "ready" | "used" | "archived";
  is_archived?: boolean; // 보관 여부(사용 상태와 독립 — 일괄 삭제에서 보호)
  created_at: string;
}

export interface CollectorCategory {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
}

/** 워드프레스·구글 블로그(구글 검색 유입)용 기본 분류 6개 */
export const DEFAULT_COLLECTOR_CATEGORIES: CollectorCategory[] = [
  { id: "cat-howto", name: "정보·How-to 가이드", slug: "how-to", sort_order: 1 },
  { id: "cat-review", name: "제품·서비스 리뷰", slug: "review", sort_order: 2 },
  { id: "cat-tech", name: "IT·테크·AI", slug: "tech", sort_order: 3 },
  { id: "cat-money", name: "재테크·경제·지원금", slug: "money", sort_order: 4 },
  { id: "cat-travel", name: "여행·라이프스타일", slug: "lifestyle", sort_order: 5 },
  { id: "cat-trend", name: "트렌드·이슈 해설", slug: "trend", sort_order: 6 },
];

export type ShortsOrder = "relevance" | "viewCount" | "date";
export type ShortsGrade = "초대박" | "대박" | "떡상" | "양호" | "보통" | "판정불가";

export interface ShortVideo {
  id: string;
  title: string;
  channelName: string;
  thumbnail: string;
  publishedAt: string;
  durationSec: number;
  views: number;
  likes: number;
  comments: number;
  subs: number | null;
  vsRatio: number | null;
  viewsPerDay: number;
  outlier: number;
  engRate: number;
  viralScore: number;
  grade: ShortsGrade;
}

export const METHOD_LABEL: Record<CollectMethod, string> = {
  http: "🌐 웹 페이지",
  rss: "📡 RSS 피드",
  news: "📰 구글 뉴스 화제",
  perplexity: "⚡ Perplexity 화제",
  shorts: "🎬 유튜브 쇼츠",
  memo: "📝 내 메모",
};
