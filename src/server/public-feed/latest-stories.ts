/**
 * 홈 "최신 이야기" 1단계 진입점 — HOME-06-LATEST-STORIES-PHASE1-20261128. server-only.
 * 기존 공개 이야기 저장소(getStoryRepository)만 읽는다. DB·네트워크·env 없음. 블로그는 not_configured 고정.
 * 판정은 latest-stories-core.ts. 기존 공개 채널 피드(index.ts·core.ts)와 관리자 RSS 모듈은 건드리지 않는다.
 */
import "server-only";
import { getStoryRepository } from "@/lib/content/repository";
import { loadLatestStories, type LatestStoriesData } from "./latest-stories-core";

export type { BlogFeedState, LatestStoriesData, LatestStory, LatestStorySource } from "./latest-stories-core";

export async function getLatestStories(now: Date = new Date()): Promise<LatestStoriesData> {
  return loadLatestStories({ listPublished: (n) => getStoryRepository().listPublished(n) }, now);
}
