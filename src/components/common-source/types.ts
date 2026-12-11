/**
 * 다섯 채널 공통 원문 화면 부품의 자료 모양(BE-COMMON-SOURCE-CONTRACT-215D697 R2 기준, 2026-12-10).
 * 서버 함수·server action은 Backend 구현 뒤 연결한다. 지금은 화면 부품이 받는 모양만 정한다.
 */

/** 처음 작성한 곳(계약 2-1 origin_channel). */
export type SourceChannel = "hub" | "threads" | "instagram" | "naver_blog" | "tistory" | "wordpress";

/** 채널 초안을 만드는 다섯 채널. */
export type DraftChannel = Exclude<SourceChannel, "hub">;

/** 채널 초안 상태(허브 targets 상태). */
export type DraftStatus = "draft" | "queued" | "publishing" | "published" | "needs_human" | "failed" | "cancelled" | "unknown";

/** 원문 고르기 목록 한 줄(계약 3절 publish_hub_list_sources). */
export interface SourceSummary {
  id: string;
  title: string;
  version: number;
  originChannel: SourceChannel;
  imageCount: number;
  /** ISO 시각 */
  updatedAt: string;
  /** 채널별 초안 상태 요약(없는 채널은 빠짐) */
  drafts: Partial<Record<DraftChannel, DraftStatus>>;
  hubDraftChannels: readonly DraftChannel[];
}

/** 채널 초안이 참조하는 원문 버전(계약 2-3 source_version·latest_version·stale). */
export interface DraftSourceInfo {
  sourceId: string;
  sourceTitle: string;
  sourceVersion: number;
  latestVersion: number;
  stale: boolean;
  /** 손으로 고친 초안(갱신 때 덮어쓰기 확인 필요, Backend Q3·Q5 답) */
  edited: boolean;
  /** 원문이 보관됨(Backend R3 5절: 갱신·되돌리기·초안 만들기 모두 ARCHIVED) */
  archived: boolean;
  status: DraftStatus;
}

/** 원문 목록 다음 쪽 커서(Backend Q4 답: updated_at·id 둘 다, 첫 쪽은 둘 다 null). */
export interface SourceCursor {
  updatedAt: string;
  id: string;
}

/** 키트 글 → 공통 원문 연결(Backend Q2 답 publish_hub_get_kit_link). */
export type KitLink =
  | { linked: false }
  | { linked: true; itemId: string; title: string; sourceVersion: number; latestVersion: number; stale: boolean; origin: boolean; archived: boolean };

/** 이전 초안 한 판(Backend Q3 답 publish_hub_list_target_revisions, 최근 10개). */
export interface TargetRevision {
  revision: number;
  sourceVersion: number | null;
  /** ISO 시각 */
  createdAt: string;
}

/** 서버가 돌려주는 고정 오류 코드(계약 3절·R2 보완 1·3·R3 BE-COMMON-SOURCE-IMPL). NEEDS_CONFIRM은 OverwriteConfirm이 맡는다. */
export type SourceErrorCode =
  | "ADMIN_ONLY"
  | "NOT_FOUND"
  | "VERSION_CONFLICT"
  | "CONFLICT"
  | "INVALID_INPUT"
  | "REQUEST_KEY_REUSED"
  | "TARGET_LOCKED"
  | "LINK_EXISTS"
  | "ARCHIVED"
  | "IMAGE_SOURCE_UNSUPPORTED"
  | "IMAGE_IMPORT_FAILED"
  | "IMAGE_LIMIT"
  | "IMAGE_DELETING"
  | "IMAGE_MISSING"
  | "SOURCE_MISMATCH"
  | "IMAGE_CHANGED"
  | "IMAGE_CHOICE_REQUIRED"
  | "IMAGE_COUNT_MISMATCH"
  | "ADAPTER_NOT_READY"
  /** 화면이 모르는 코드(서버 규격이 늘었을 때). 원래 코드는 SourceError.raw에 남긴다. */
  | "UNKNOWN";

export interface SourceError {
  code: SourceErrorCode;
  /** IMAGE_SOURCE_UNSUPPORTED: 몇 번째 사진인지(1부터) */
  imageIndex?: number;
  /** UNKNOWN일 때 서버가 보낸 원래 코드 */
  raw?: string;
}

/**
 * 갱신(publish_hub_refresh_target) 결과를 화면 상태로(Codex-test 부품 검수 1번, Backend R3 2절).
 * done = 바뀜, confirm = NEEDS_CONFIRM(바뀌는 칸·두 판 번호를 OverwriteConfirm으로), error = 고정 오류.
 */
export type RefreshOutcome =
  | { kind: "done"; targetVersion: number | null; sourceVersion: number | null }
  | { kind: "confirm"; changedKeys: string[]; targetVersion: number; sourceVersion: number }
  | { kind: "error"; error: SourceError };
