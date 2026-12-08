import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/server/kit-instagram/lib/auth";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { getInstaAccountForUser } from "@/server/kit-instagram/lib/instagram/memberAccount";
import { PostForm } from "@/components/kit-instagram/posts/PostForm";
import { SlideGallery } from "@/components/kit-instagram/posts/SlideGallery";
import { updatePostAction } from "@/server/kit-instagram/lib/actions/posts";
import { toDatetimeLocalValue } from "@/server/kit-instagram/lib/date";

// "즉시 게시" 선택 시 이 페이지의 서버 액션(updatePostAction)이 publishPost()까지 호출한다.
// posts/new/page.tsx와 동일한 이유로 넉넉하게 늘린다.
// 글 만들기 화면 한도(BE-LOGIN-AI-TIMEOUT R2): 카드뉴스 캡션 90초 뒤 이어쓰기 45초가 붙으면 135초라 180초로 둔다.
// 즉시 게시: 앞 단계(틀 만들기, 처리 완료 기다리기)가 짧으면 마지막 게시(120초) 한도가 먼저 와 결과 모름으로 남는다.
// 앞 단계가 길면(틀 약 95초 + 기다리기 최대 60초 + 마지막 120초) 180초에서 화면이 먼저 끊겨 글이 게시 중으로 남고,
// 6분(PUBLISH_STUCK_THRESHOLD_MS) 뒤 멈춘 글로 잡혀 확인 뒤 다시 게시로만 다룬다(저절로 다시 게시하지 않음).
export const maxDuration = 180;

export default async function PostEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const supabase = await createClient();

  const [{ data: post }, { data: account }, { data: slides }] = await Promise.all([
    supabase.from("insta_posts").select("*").eq("id", id).eq("user_id", user.id).maybeSingle(),
    getInstaAccountForUser(supabase, user.id).then((data) => ({ data })),
    supabase
      .from("insta_post_slides")
      .select("*")
      .eq("post_id", id)
      .eq("user_id", user.id)
      .order("slide_order", { ascending: true }),
  ]);

  if (!post) notFound();

  const isEditable = post.status === "draft" || post.status === "scheduled" || post.status === "failed";
  if (!isEditable) redirect(`/admin/automation/instagram/posts/${id}`);

  const boundUpdateAction = updatePostAction.bind(null, post.id);

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-6 text-2xl font-semibold text-slate-100">게시글 수정</h1>

      <div className="mb-8">
        <h2 className="mb-3 text-sm font-medium text-neutral-700">
          {post.post_type === "card_news" ? "카드뉴스 슬라이드" : "이미지"}
        </h2>
        <SlideGallery postId={post.id} slides={slides ?? []} />
      </div>

      <PostForm
        action={boundUpdateAction}
        submitLabel="저장하기"
        mode="edit"
        initialPostType={post.post_type}
        initialCaption={post.caption}
        initialHashtags={post.hashtags ?? []}
        initialScheduledAtLocal={toDatetimeLocalValue(post.scheduled_at)}
        initialPublishMode={post.status === "scheduled" ? "schedule" : "draft"}
        hasInstagramAccount={Boolean(account)}
      />
    </div>
  );
}
