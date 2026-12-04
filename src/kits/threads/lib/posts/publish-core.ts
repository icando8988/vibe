import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/kits/threads/types/database.types";
import { isThreadsPublishOutcomeUnknown, publishThreadsPost } from "@/kits/threads/lib/threads/client";
import { threadsPublishEnabled } from "@/kits/threads/lib/posts/publish-gate";

interface PublishPostParams {
  supabase: SupabaseClient<Database>;
  postId: string;
  userId: string;
  content: string;
  imageUrl: string | null;
  threadsUserId: string;
  accessToken: string;
  allowUnknownRetry?: boolean;
}

interface PublishPostOutcome {
  success: boolean;
  errorMessage?: string;
}

// posts/accounts 테이블 RLS를 우회해야 하는 예약 게시 배치와, 사용자 세션으로
// 실행되는 즉시 게시 양쪽에서 재사용하는 게시 처리 로직입니다.
export async function publishPost(params: PublishPostParams): Promise<PublishPostOutcome> {
  const { supabase, postId, userId, content, imageUrl, threadsUserId, accessToken, allowUnknownRetry = false } = params;

  if (!(await threadsPublishEnabled(userId))) {
    const errorMessage = "Threads 게시 스위치(global·threads) 또는 암호화 키 저장소가 꺼져 있어 게시하지 않았습니다.";
    await supabase.from("threads_posts").update({ status: "failed", error_message: errorMessage }).eq("id", postId).eq("user_id", userId);
    return { success: false, errorMessage };
  }

  const { data: claimed, error: claimError } = await supabase
    .from("threads_posts")
    .update({ status: "publishing", error_message: null })
    .eq("id", postId)
    .eq("user_id", userId)
    .in("status", allowUnknownRetry ? ["draft", "scheduled", "failed", "publish_unknown"] : ["draft", "scheduled", "failed"])
    .select("id")
    .maybeSingle();
  if (claimError || !claimed) {
    return { success: false, errorMessage: "이미 게시 처리 중이거나 재시도할 수 없는 글입니다." };
  }

  const imageUrls = imageUrl ? imageUrl.split(",").map((u) => u.trim()).filter(Boolean) : [];

  try {
    const { threadsPostId, permalink } = await publishThreadsPost({
      accessToken,
      threadsUserId,
      text: content,
      imageUrl: imageUrls.length === 1 ? imageUrls[0] : null,
      imageUrls: imageUrls.length > 1 ? imageUrls : undefined,
    });

    await supabase
      .from("threads_posts")
      .update({
        status: "published",
        threads_post_id: threadsPostId,
        threads_permalink: permalink,
        error_message: null,
      })
      .eq("id", postId)
      .eq("user_id", userId);

    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.";

    const outcomeUnknown = isThreadsPublishOutcomeUnknown(error);
    await supabase
      .from("threads_posts")
      .update({
        status: outcomeUnknown ? "publish_unknown" : "failed",
        error_message: errorMessage,
      })
      .eq("id", postId)
      .eq("user_id", userId);

    return { success: false, errorMessage };
  }
}
