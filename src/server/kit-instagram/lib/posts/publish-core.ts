import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, InstagramAuthMethod, PostStatus } from "@/server/kit-instagram/types/database.types";
import { publishInstagramPost, publishInstagramCarousel, graphBaseFor, isInstagramPublishOutcomeUnknown } from "@/server/kit-instagram/lib/instagram/client";

interface PublishPostParams {
  supabase: SupabaseClient<Database>;
  postId: string;
  userId: string;
  caption: string;
  hashtags: string[];
  igUserId: string;
  accessToken: string;
  authMethod: InstagramAuthMethod;
  /**
   * 있으면 이 상태들에서만 publishing으로 잡고(조건부), 못 잡으면 게시하지 않는다 — 「확인 뒤 다시 게시」 두 번 누름 막기.
   * updatedAt을 같이 주면 그 시각 그대로인 글만 잡는다(멈춘 publishing 글).
   */
  claimFrom?: { statuses: PostStatus[]; updatedAt?: string };
}

interface PublishPostOutcome {
  success: boolean;
  errorMessage?: string;
  /** 마지막 게시를 보냈는지 알 수 없음(publish_unknown 또는 확인 안내 failed로 기록) */
  outcomeUnknown?: boolean;
}

/** DB에 publish_unknown 값이 아직 없을 때(마이그레이션 전) 대신 남기는 failed 문구 앞머리 */
export const INSTAGRAM_CHECK_FIRST_PREFIX = "[인스타그램에서 먼저 확인] ";

/** 캡션 본문 + 해시태그 블록을 합쳐 실제 인스타그램에 전송할 캡션 텍스트를 만든다. */
export function buildInstagramCaption(caption: string, hashtags: string[]): string {
  const tags = hashtags.filter((h) => h.trim().length > 0);
  if (tags.length === 0) return caption;
  return `${caption}\n\n${tags.map((h) => `#${h.replace(/^#/, "")}`).join(" ")}`;
}

// insta_posts/insta_accounts/insta_post_slides 테이블 RLS를 우회해야 하는 예약 게시 배치와,
// 사용자 세션으로 실행되는 즉시 게시 양쪽에서 재사용하는 게시 처리 로직입니다.
// 슬라이드(insta_post_slides)를 slide_order 순으로 조회해서, 1장이면 피드(IMAGE), 2장 이상이면
// 카드뉴스(CAROUSEL)로 자동 분기합니다 (insta_auto_poster/README.md "카드뉴스 아키텍처 결정" 참고).
export async function publishPost(params: PublishPostParams): Promise<PublishPostOutcome> {
  const { supabase, postId, userId, caption, hashtags, igUserId, accessToken, authMethod, claimFrom } = params;
  const graphBase = graphBaseFor(authMethod);

  if (claimFrom) {
    let claim = supabase
      .from("insta_posts")
      .update({ status: "publishing", error_message: null })
      .eq("id", postId)
      .eq("user_id", userId)
      .in("status", claimFrom.statuses);
    if (claimFrom.updatedAt) claim = claim.eq("updated_at", claimFrom.updatedAt);
    const { data: claimed, error: claimError } = await claim.select("id").maybeSingle();
    if (claimError || !claimed) {
      return { success: false, errorMessage: "이미 게시 처리 중이거나 다시 게시할 수 없는 글입니다." };
    }
  } else {
    await supabase
      .from("insta_posts")
      .update({ status: "publishing", error_message: null })
      .eq("id", postId)
      .eq("user_id", userId);
  }

  try {
    const { data: slides, error: slidesError } = await supabase
      .from("insta_post_slides")
      .select("image_url")
      .eq("post_id", postId)
      .eq("user_id", userId)
      .order("slide_order", { ascending: true });

    if (slidesError) throw new Error(slidesError.message);

    const imageUrls = (slides ?? []).map((s) => s.image_url).filter((url): url is string => !!url);
    if (imageUrls.length === 0) {
      throw new Error("게시할 이미지가 없습니다. 슬라이드 이미지를 먼저 생성해주세요.");
    }

    const finalCaption = buildInstagramCaption(caption, hashtags);
    const { mediaId, permalink } =
      imageUrls.length === 1
        ? await publishInstagramPost({ actorId: userId, graphBase, accessToken, igUserId, imageUrl: imageUrls[0]!, caption: finalCaption })
        : await publishInstagramCarousel({ actorId: userId, graphBase, accessToken, igUserId, imageUrls, caption: finalCaption });

    const done = {
      status: "published" as const,
      ig_media_id: mediaId,
      ig_permalink: permalink || null, // 게시 뒤 주소 조회만 실패하면 빈 값 → null(게시는 성공)
      error_message: null,
    };
    // 2026-10-22 게시한 시각(대시보드 7일 그래프 기준). 설치 키트 DB에 published_at 칸이 아직 없으면(업그레이드 SQL 전)
    // 칸을 빼고 다시 저장한다 — 실제로 게시된 글이 「게시 중」 상태로 멈추지 않게.
    const { error: doneError } = await supabase
      .from("insta_posts")
      .update({ ...done, published_at: new Date().toISOString() })
      .eq("id", postId)
      .eq("user_id", userId);
    if (doneError && /published_at/.test(doneError.message ?? "")) {
      await supabase.from("insta_posts").update(done).eq("id", postId).eq("user_id", userId);
    }

    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.";

    if (isInstagramPublishOutcomeUnknown(error)) {
      // 게시됐을 수 있다: 다시 보내지 않는 publish_unknown으로. DB에 그 값이 아직 없으면(마이그레이션 전) 확인 안내를 붙인 failed로 남긴다.
      const { error: unknownError } = await supabase
        .from("insta_posts")
        .update({ status: "publish_unknown", error_message: errorMessage })
        .eq("id", postId)
        .eq("user_id", userId);
      if (unknownError) {
        await supabase
          .from("insta_posts")
          .update({ status: "failed", error_message: `${INSTAGRAM_CHECK_FIRST_PREFIX}${errorMessage}` })
          .eq("id", postId)
          .eq("user_id", userId);
      }
      return { success: false, errorMessage, outcomeUnknown: true };
    }

    await supabase
      .from("insta_posts")
      .update({
        status: "failed",
        error_message: errorMessage,
      })
      .eq("id", postId)
      .eq("user_id", userId);

    return { success: false, errorMessage };
  }
}
