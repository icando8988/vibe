import Link from "next/link";
import { requireUser } from "@/kits/threads/lib/auth";
import { createClient } from "@/kits/threads/lib/supabase/server";
import { Button } from "@/kits/threads/components/ui/Button";
import { StatusBadge } from "@/kits/threads/components/posts/StatusBadge";
import { DeleteButton } from "@/kits/threads/components/posts/DeleteButton";
import { POST_STATUS_LABELS, type PostStatus } from "@/kits/threads/types/post";
import { deletePostAction } from "@/kits/threads/lib/actions/posts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { memberSchedulerState } from "@/kits/threads/lib/posts/memberScheduler";
import { SchedulePublishingControl } from "@/kits/threads/components/posts/SchedulePublishingControl";
import { deferralCount, KIT_MAX_DEADLINE_DEFERRALS } from "@/kits/threads/lib/posts/deferral-mark";

const FILTERS: Array<{ value: PostStatus | "all"; label: string }> = [
  { value: "all", label: "전체" },
  { value: "draft", label: POST_STATUS_LABELS.draft },
  { value: "scheduled", label: POST_STATUS_LABELS.scheduled },
  { value: "publish_unknown", label: POST_STATUS_LABELS.publish_unknown },
  { value: "published", label: POST_STATUS_LABELS.published },
  { value: "failed", label: POST_STATUS_LABELS.failed },
];

const VALID_STATUSES: readonly PostStatus[] = ["draft", "scheduled", "publishing", "publish_unknown", "published", "failed"];

function isPostStatus(value: string): value is PostStatus {
  return (VALID_STATUSES as readonly string[]).includes(value);
}

export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await requireUser();
  const supabase = await createClient();
  const { status } = await searchParams;

  let query = supabase
    .from("threads_posts")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (status && status !== "all" && isPostStatus(status)) {
    query = query.eq("status", status);
  }

  const [{ data: posts }, schedulerState] = await Promise.all([
    query,
    memberSchedulerState(createAdminClient() as unknown as SupabaseClient, user.id),
  ]);

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-neutral-100">게시글 관리</h1>
        <Link href="/admin/automation/threads/posts/new">
          <Button>새 게시글 작성</Button>
        </Link>
      </div>

      {/* 예약 발행 상태·전체 일시정지/재개(v1.19) — 지침 docs/SCHEDULER_POLICY.md */}
      <SchedulePublishingControl key={schedulerState.state} initial={schedulerState} />

      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((filter) => (
          <Link
            key={filter.value}
            href={filter.value === "all" ? "/admin/automation/threads/posts" : `/admin/automation/threads/posts?status=${filter.value}`}
            className={`rounded-full px-3 py-1.5 max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] text-xs font-medium ${
              (status ?? "all") === filter.value
                ? "bg-white text-neutral-900 ring-2 ring-white ring-offset-2 ring-offset-neutral-900"
                : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
            }`}
          >
            {filter.label}
          </Link>
        ))}
      </div>

      <div className="rounded-lg border border-neutral-200 bg-white">
        {!posts || posts.length === 0 ? (
          <p className="p-6 text-sm text-neutral-500">게시글이 없습니다.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {posts.map((post) => (
              <li key={post.id} className="flex items-center gap-2 p-4 hover:bg-neutral-50">
                <Link href={`/admin/automation/threads/posts/${post.id}`} className="flex min-w-0 flex-1 items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-neutral-900">{post.content}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                      <span>
                        {post.status === "scheduled" && post.scheduled_at
                          ? `예약: ${new Date(post.scheduled_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}`
                          : new Date(post.created_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}
                      </span>
                      {post.status === "scheduled" && deferralCount(post.error_message) > 0 && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
                          미룸 {deferralCount(post.error_message)}/{KIT_MAX_DEADLINE_DEFERRALS}
                        </span>
                      )}
                      {post.video_filename && (
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-600">
                          🎬 {post.video_filename}
                        </span>
                      )}
                    </p>
                  </div>
                  <StatusBadge status={post.status} />
                </Link>
                <form action={deletePostAction}>
                  <input type="hidden" name="postId" value={post.id} />
                  <DeleteButton className="flex-shrink-0" />
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
