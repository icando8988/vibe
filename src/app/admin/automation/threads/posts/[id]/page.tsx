import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/kits/threads/lib/auth";
import { getThreadsAccountForUser } from "@/kits/threads/lib/threads/memberAccount";
import { createClient } from "@/kits/threads/lib/supabase/server";
import { StatusBadge } from "@/kits/threads/components/posts/StatusBadge";
import { Button } from "@/kits/threads/components/ui/Button";
import { deletePostAction, publishNowAction, retryUnknownPublishAction } from "@/kits/threads/lib/actions/posts";
import { DeleteButton } from "@/kits/threads/components/posts/DeleteButton";
import { RetryUnknownPublishButton } from "@/kits/threads/components/posts/RetryUnknownPublishButton";
import { threadsErrorMessageForDisplay } from "@/kits/threads/lib/posts/error-message";
import { deferralCount, KIT_MAX_DEADLINE_DEFERRALS } from "@/kits/threads/lib/posts/deferral-mark";

export default async function PostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const supabase = await createClient();

  const [{ data: post }, account] = await Promise.all([
    supabase.from("threads_posts").select("*").eq("id", id).eq("user_id", user.id).maybeSingle(),
    getThreadsAccountForUser(user.id),
  ]);

  if (!post) notFound();

  const isEditable =
    post.status === "draft" ||
    post.status === "scheduled" ||
    post.status === "failed";

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-neutral-100">게시글 결과</h1>
        <StatusBadge status={post.status} />
      </div>

      {post.status === "failed" && post.error_message && (
        <div className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          <p className="font-medium">게시 실패 사유</p>
          <p className="mt-1">{threadsErrorMessageForDisplay(post.error_message)}</p>
        </div>
      )}

      {post.status === "publishing" && (
        <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="font-medium">게시 결과 확인 필요</p>
          <p className="mt-1">Threads가 요청을 받았을 수 있어 중복 방지를 위해 자동 재시도하지 않았습니다. Threads에서 게시 여부를 확인한 뒤 조치하세요.</p>
          {post.error_message && <p className="mt-1">{post.error_message}</p>}
        </div>
      )}
      {post.status === "publish_unknown" && (
        <div className="mb-6 rounded-lg border border-orange-300 bg-orange-50 p-4 text-sm text-orange-900">
          <p className="font-medium">Threads에서 실제 게시 여부를 먼저 확인하세요.</p>
          <p className="mt-1">게시되지 않은 것을 확인한 경우에만 아래 버튼으로 한 번 다시 게시할 수 있습니다. 예약 실행은 이 글을 다시 보내지 않습니다.</p>
          {post.error_message && <p className="mt-1">{post.error_message}</p>}
        </div>
      )}

      {post.status === "published" && post.threads_permalink && (
        <div className="mb-6 rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-800">
          <p className="font-medium">Threads에 게시되었습니다.</p>
          <a
            href={post.threads_permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 block underline"
          >
            {post.threads_permalink}
          </a>
        </div>
      )}

      {post.status === "scheduled" && post.scheduled_at && (
        <div className="mb-6 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800">
          예약 게시 시각: {new Date(post.scheduled_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}
        </div>
      )}
      {/* 마감이 모자라 다음 예약 실행으로 미룬 글(R1B 미룸 표시, 횟수는 deferral-mark.ts). 3번 넘으면 실패 상자가 이어받는다. */}
      {post.status === "scheduled" && deferralCount(post.error_message) > 0 && (
        <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
          처리가 오래 걸려 다음 예약 실행에 다시 시도합니다({deferralCount(post.error_message)}/{KIT_MAX_DEADLINE_DEFERRALS}). 게시는 아직 보내지 않았습니다.
        </div>
      )}

      {/* 완성된 게시글 + 이미지 미리보기 (실제 Threads에 보이는 모습과 유사하게) */}
      <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">
        {post.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.image_url}
            alt="게시글 이미지"
            className="max-h-[420px] w-full object-cover"
          />
        )}
        <div className="p-5">
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-neutral-900">
            {post.content}
          </p>
          {post.video_filename && (
            <span className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700">
              🎬 동영상 첨부: {post.video_filename}
            </span>
          )}
          <p className="mt-3 text-xs text-neutral-400">
            {new Date(post.created_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}
          </p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-6">
        {post.status === "publish_unknown" && (
          <RetryUnknownPublishButton action={retryUnknownPublishAction} postId={post.id} />
        )}
        {isEditable && (
          <Link href={`/admin/automation/threads/posts/${post.id}/edit`}>
            <Button type="button" variant="secondary">
              수정하기
            </Button>
          </Link>
        )}
        {isEditable && post.status !== "scheduled" && (
          <form action={publishNowAction}>
            <input type="hidden" name="postId" value={post.id} />
            <Button type="submit" disabled={!account}>
              지금 게시하기
            </Button>
          </form>
        )}
        <form action={deletePostAction}>
          <input type="hidden" name="postId" value={post.id} />
          <DeleteButton variant="solid" />
        </form>
      </div>

      {isEditable && post.status !== "scheduled" && !account && (
        <p className="mt-2 text-xs text-red-600">
          Threads 계정이 연결되어 있지 않아 즉시 게시할 수 없습니다. 계정 연결 후 이용해주세요.
        </p>
      )}
    </div>
  );
}
