"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/kits/threads/lib/supabase/server";
import { requireProgramAccess } from "@/kits/threads/lib/access";
import { postFormSchema } from "@/kits/threads/lib/validation";
import { publishPost } from "@/kits/threads/lib/posts/publish-core";
import { dispatchScheduledPostsForUser } from "@/kits/threads/lib/posts/dispatch";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { getThreadsAccountForUser } from "@/kits/threads/lib/threads/memberAccount";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureMemberSchedulerRunning, memberCronjobKey, memberSchedulerMode, platformSchedulerEnabled } from "@/kits/threads/lib/posts/memberScheduler";
import { threadsErrorMessageForDisplay } from "@/kits/threads/lib/posts/error-message";

const EDIT_BLOCKED_MESSAGE = "게시 완료되었거나 게시 중·결과 확인이 필요한 글은 수정할 수 없습니다.";

/**
 * R2C: 지금 게시의 실패 기록. 여기 오는 오류는 publishPost가 글을 잡기 전(계정 읽기 등)뿐이다 —
 * publishPost는 draft·scheduled·failed일 때만 「게시 중」으로 잡고, 잡은 뒤 오류는 안에서 처리해 결과로 돌려준다.
 * 그래서 아직 아무도 안 잡은 글에만 실패를 적는다. 다른 창이 이미 잡은 「게시 중」 글을 실패로 덮으면
 * 다시 게시할 수 있게 되어 중복 게시 위험이 생긴다.
 */
async function markFailedIfNotClaimed(supabase: Awaited<ReturnType<typeof createClient>>, postId: string, message: string) {
  await supabase
    .from("threads_posts")
    .update({ status: "failed", error_message: message })
    .eq("id", postId)
    .in("status", ["draft", "scheduled", "failed"]);
}

export interface PostActionState {
  error?: string;
}

// v1.21: 공용 연결 계정(다른 Threads 프로그램에서 연결한 것 포함) → 없으면 이 프로그램 표
async function getThreadsAccountOrError(
  _supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
) {
  const data = await getThreadsAccountForUser(userId);
  if (!data) {
    throw new Error("먼저 Threads 계정을 연결해주세요.");
  }
  return data;
}

function parsePostForm(formData: FormData) {
  return postFormSchema.safeParse({
    content: formData.get("content"),
    imageUrl: formData.get("imageUrl") ?? "",
    videoFileName: formData.get("videoFileName") ?? "",
    publishMode: formData.get("publishMode"),
    scheduledAt: formData.get("scheduledAt") ?? "",
  });
}

/**
 * 예약 전 확인(v1.19): 회원에게 적용된 실행 방식과 관리자 cron-job.org 연결 상태를 확인한다.
 * 지침: 루트 docs/SCHEDULER_POLICY.md
 */
async function checkScheduleReady(userId: string): Promise<{ error?: string; cronjobKey: string | null }> {
  const service = createAdminClient() as unknown as SupabaseClient;
  const mode = await memberSchedulerMode(service, userId);
  if (mode === "cronjob") {
    const key = await memberCronjobKey(service, userId);
    if (!key) return { cronjobKey: null, error: "사이트 cron-job.org 연결이 아직 설정되지 않았습니다. 관리자에게 연결을 요청해 주세요." };
    return { cronjobKey: key };
  }
  if (!platformSchedulerEnabled()) return { cronjobKey: null, error: "사이트 예약 호출이 꺼져 있습니다. 관리자에게 cron-job.org 연결을 요청해 주세요." };
  return { cronjobKey: null };
}

/** 예약 뒤(v1.19): cron-job.org 회원별 작업을 켠다. 실패하면 예약을 초안으로 되돌리고 안내를 돌려준다. */
async function startMemberScheduler(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, postId: string, cronjobKey: string | null): Promise<string | null> {
  if (!cronjobKey) return null;
  try {
    await ensureMemberSchedulerRunning(createAdminClient() as unknown as SupabaseClient, userId, cronjobKey);
    return null;
  } catch (err) {
    await supabase.from("threads_posts").update({ status: "draft", scheduled_at: null }).eq("id", postId).eq("user_id", userId).eq("status", "scheduled");
    return `예약 실행 작업을 켜지 못해 예약을 취소하고 초안으로 저장했습니다. ${err instanceof Error ? err.message : ""}`.trim();
  }
}

export async function createPostAction(
  _prevState: PostActionState,
  formData: FormData,
): Promise<PostActionState> {
  const parsed = parsePostForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "입력값을 확인해주세요." };
  }

  const user = await requireProgramAccess();
  const supabase = await createClient();
  const { content, imageUrl, videoFileName, publishMode, scheduledAt } = parsed.data;

  const status = publishMode === "now" ? "draft" : publishMode === "schedule" ? "scheduled" : "draft";
  const schedule = publishMode === "schedule" ? await checkScheduleReady(user.id) : null;
  if (schedule?.error) return { error: schedule.error };
  let account: Awaited<ReturnType<typeof getThreadsAccountOrError>> | null = null;
  if (publishMode === "schedule" || publishMode === "now") {
    try { account = await getThreadsAccountOrError(supabase, user.id); }
    catch (error) { return { error: error instanceof Error ? error.message : "Threads 연결을 확인할 수 없습니다." }; }
  }

  const { data: inserted, error } = await supabase
    .from("threads_posts")
    .insert({
      user_id: user.id,
      content,
      image_url: imageUrl || null,
      video_filename: videoFileName || null,
      status,
      scheduled_at: publishMode === "schedule" ? scheduledAt : null,
      connection_id: account?.connection_id ?? null,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    return { error: error?.message ?? "게시글 저장에 실패했습니다." };
  }

  if (schedule) {
    const scheduleError = await startMemberScheduler(supabase, user.id, inserted.id, schedule.cronjobKey);
    if (scheduleError) return { error: scheduleError };
  }

  if (publishMode === "now") {
    try {
      if (!account) throw new Error("Threads 연결을 확인할 수 없습니다.");
      await publishPost({
        supabase,
        postId: inserted.id,
        userId: user.id,
        content,
        imageUrl: imageUrl || null,
        threadsUserId: account.threads_user_id,
        accessToken: account.access_token,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "게시에 실패했습니다.";
      await markFailedIfNotClaimed(supabase, inserted.id, message);
    }
  }

  revalidatePath("/admin/automation/threads/posts");
  redirect(`/admin/automation/threads/posts/${inserted.id}`);
}

export async function updatePostAction(
  postId: string,
  _prevState: PostActionState,
  formData: FormData,
): Promise<PostActionState> {
  const parsed = parsePostForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "입력값을 확인해주세요." };
  }

  const user = await requireProgramAccess();
  const supabase = await createClient();
  const { content, imageUrl, videoFileName, publishMode, scheduledAt } = parsed.data;

  const { data: existing } = await supabase
    .from("threads_posts")
    .select("status")
    .eq("id", postId)
    .eq("user_id", user.id)
    .single();

  // R2B: publish_unknown(결과 확인 필요)도 고치지 않는다 — 고쳐서 임시저장·예약으로 바꾸면 확인 없이 다시 게시될 수 있다(인스타와 같음).
  if (!existing || existing.status === "published" || existing.status === "publishing" || existing.status === "publish_unknown") {
    return { error: EDIT_BLOCKED_MESSAGE };
  }

  const status = publishMode === "schedule" ? "scheduled" : "draft";
  const schedule = publishMode === "schedule" ? await checkScheduleReady(user.id) : null;
  if (schedule?.error) return { error: schedule.error };
  let account: Awaited<ReturnType<typeof getThreadsAccountOrError>> | null = null;
  if (publishMode === "schedule" || publishMode === "now") {
    try { account = await getThreadsAccountOrError(supabase, user.id); }
    catch (error) { return { error: error instanceof Error ? error.message : "Threads 연결을 확인할 수 없습니다." }; }
  }

  const { data: saved, error } = await supabase
    .from("threads_posts")
    .update({
      content,
      image_url: imageUrl || null,
      video_filename: videoFileName || null,
      status,
      scheduled_at: publishMode === "schedule" ? scheduledAt : null,
      connection_id: account?.connection_id ?? null,
      error_message: null, // R1B: 다시 저장하면 「마감 미룸」 횟수도 처음부터
    })
    .eq("id", postId)
    .eq("user_id", user.id)
    // R2B: 읽은 뒤 예약 실행이 잡았거나 결과 확인 필요로 바뀐 글은 덮어쓰지 않는다.
    .in("status", ["draft", "scheduled", "failed"])
    .select("id")
    .maybeSingle();

  if (error) {
    return { error: threadsErrorMessageForDisplay(error.message) ?? "게시글 저장에 실패했습니다." };
  }
  if (!saved) {
    return { error: EDIT_BLOCKED_MESSAGE };
  }

  if (schedule) {
    const scheduleError = await startMemberScheduler(supabase, user.id, postId, schedule.cronjobKey);
    if (scheduleError) return { error: scheduleError };
  }

  if (publishMode === "now") {
    try {
      if (!account) throw new Error("Threads 연결을 확인할 수 없습니다.");
      await publishPost({
        supabase,
        postId,
        userId: user.id,
        content,
        imageUrl: imageUrl || null,
        threadsUserId: account.threads_user_id,
        accessToken: account.access_token,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "게시에 실패했습니다.";
      await markFailedIfNotClaimed(supabase, postId, message);
    }
  }

  revalidatePath("/admin/automation/threads/posts");
  revalidatePath(`/admin/automation/threads/posts/${postId}`);
  redirect(`/admin/automation/threads/posts/${postId}`);
}

export async function deletePostAction(formData: FormData) {
  const postId = String(formData.get("postId"));
  const user = await requireProgramAccess();
  const supabase = await createClient();

  await supabase.from("threads_posts").delete().eq("id", postId).eq("user_id", user.id);

  revalidatePath("/admin/automation/threads/posts");
  redirect("/admin/automation/threads/posts");
}

export async function publishNowAction(formData: FormData) {
  const postId = String(formData.get("postId"));
  const user = await requireProgramAccess();
  const supabase = await createClient();

  const { data: post } = await supabase
    .from("threads_posts")
    .select("*")
    .eq("id", postId)
    .eq("user_id", user.id)
    .single();

  if (!post) {
    redirect("/admin/automation/threads/posts");
  }
  if (post.status === "published" || post.status === "publishing" || post.status === "publish_unknown") {
    revalidatePath(`/admin/automation/threads/posts/${postId}`);
    redirect(`/admin/automation/threads/posts/${postId}`);
  }

  try {
    const account = await getThreadsAccountOrError(supabase, user.id);
    await supabase.from("threads_posts").update({ connection_id: account.connection_id }).eq("id", post.id).eq("user_id", user.id);
    await publishPost({
      supabase,
      postId: post.id,
      userId: user.id,
      content: post.content,
      imageUrl: post.image_url,
      threadsUserId: account.threads_user_id,
      accessToken: account.access_token,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "게시에 실패했습니다.";
    await markFailedIfNotClaimed(supabase, postId, message);
  }

  revalidatePath("/admin/automation/threads/posts");
  revalidatePath(`/admin/automation/threads/posts/${postId}`);
  redirect(`/admin/automation/threads/posts/${postId}`);
}

/** 불확실 게시 결과를 관리자가 Threads에서 미게시로 확인한 뒤에만 한 번 재전송한다. */
export async function retryUnknownPublishAction(formData: FormData) {
  const postId = String(formData.get("postId") ?? "");
  const user = await requireProgramAccess();
  const supabase = await createClient();
  const { data: post } = await supabase.from("threads_posts").select("*")
    .eq("id", postId).eq("user_id", user.id).eq("status", "publish_unknown").maybeSingle();
  if (!post) redirect("/admin/automation/threads/posts");

  try {
    const account = await getThreadsAccountOrError(supabase, user.id);
    await supabase.from("threads_posts").update({ connection_id: account.connection_id })
      .eq("id", post.id).eq("user_id", user.id).eq("status", "publish_unknown");
    await publishPost({
      supabase, postId: post.id, userId: user.id, content: post.content,
      imageUrl: post.image_url, threadsUserId: account.threads_user_id,
      accessToken: account.access_token, allowUnknownRetry: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Threads 연결을 확인할 수 없습니다.";
    await supabase.from("threads_posts").update({ error_message: message })
      .eq("id", postId).eq("user_id", user.id).eq("status", "publish_unknown");
  }
  revalidatePath("/admin/automation/threads/posts");
  revalidatePath(`/admin/automation/threads/posts/${postId}`);
  redirect(`/admin/automation/threads/posts/${postId}`);
}

export async function dispatchScheduledPostsAction() {
  const user = await requireProgramAccess();
  const supabase = await createClient();
  await dispatchScheduledPostsForUser(supabase, user.id);

  revalidatePath("/admin/automation/threads/posts");
  revalidatePath("/admin/automation/threads");
  redirect("/admin/automation/threads/posts");
}
