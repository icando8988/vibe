import type { Database, PostStatus } from "./database.types";

export type Post = Database["public"]["Tables"]["threads_posts"]["Row"];
export type ThreadsAccount = Database["public"]["Tables"]["threads_accounts"]["Row"];
export type ThreadsCandidate = Database["public"]["Tables"]["threads_candidates"]["Row"];
export type ThreadsCategory = Database["public"]["Tables"]["threads_categories"]["Row"];

export type { PostStatus };

export const POST_STATUS_LABELS: Record<PostStatus, string> = {
  draft: "임시저장",
  scheduled: "예약됨",
  publishing: "게시 중",
  publish_unknown: "결과 확인 필요",
  published: "게시 완료",
  failed: "게시 실패",
};
