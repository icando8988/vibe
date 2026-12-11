// 공통 원문 화면 부품 검수용 가짜 자료(시험에만 쓴다. 운영 화면·server action에서 쓰지 않음).
import type { DraftSourceInfo, KitLink, SourceSummary, TargetRevision } from "@/components/common-source/types";

const FIRST: SourceSummary = {
  id: "src-a",
  title: "작심천일 1일차 — 노란선 따라 첫 출근 라이딩",
  version: 3,
  originChannel: "threads",
  imageCount: 2,
  updatedAt: "2026-12-10T12:30:00.000Z",
  drafts: { threads: "published", instagram: "draft" },
  hubDraftChannels: ["threads", "instagram"],
};

export const FAKE_SOURCES: SourceSummary[] = [
  FIRST,
  {
    id: "src-b",
    title: "아주아주긴제목띄어쓰기없이이어지는원문제목으로좁은화면에서끊김확인용입니다정말로길게씁니다",
    version: 1,
    originChannel: "hub",
    imageCount: 0,
    updatedAt: "2026-12-09T23:05:00.000Z",
    drafts: {},
    hubDraftChannels: [],
  },
  {
    id: "src-c",
    title: "티스토리에서 처음 쓴 훈련 정리",
    version: 7,
    originChannel: "tistory",
    imageCount: 10,
    updatedAt: "2026-12-08T01:00:00.000Z",
    drafts: { tistory: "needs_human", naver_blog: "failed", wordpress: "queued" },
    hubDraftChannels: ["tistory", "naver_blog", "wordpress"],
  },
];

export const NEXT_CURSOR = { updatedAt: "2026-12-08T01:00:00.000Z", id: "src-c" };

export const DRAFT_FRESH: DraftSourceInfo = { sourceId: FIRST.id, sourceTitle: FIRST.title, sourceVersion: 3, latestVersion: 3, stale: false, edited: false, archived: false, status: "draft" };
export const DRAFT_STALE: DraftSourceInfo = { ...DRAFT_FRESH, sourceVersion: 2, stale: true };
export const DRAFT_STALE_EDITED: DraftSourceInfo = { ...DRAFT_STALE, edited: true };
export const DRAFT_STALE_LOCKED: DraftSourceInfo = { ...DRAFT_STALE, status: "published" };
/** 보관된 원문(보관도 판 번호를 올리므로 stale로 보일 수 있음, Codex-test 부품 검수 2번) */
export const DRAFT_ARCHIVED: DraftSourceInfo = { ...DRAFT_STALE_EDITED, archived: true };

export const KIT_UNLINKED: KitLink = { linked: false };
export const KIT_LINKED: KitLink = { linked: true, itemId: FIRST.id, title: FIRST.title, sourceVersion: 2, latestVersion: 3, stale: true, origin: true, archived: false };
export const KIT_ARCHIVED: KitLink = { ...KIT_LINKED, origin: false, archived: true };

export const REVISIONS: TargetRevision[] = [
  { revision: 4, sourceVersion: 3, createdAt: "2026-12-10T12:40:00.000Z" },
  { revision: 3, sourceVersion: null, createdAt: "2026-12-10T03:05:00.000Z" },
];
