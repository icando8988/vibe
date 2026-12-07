"use server";

import { NEWSBLUR_RECONNECT_MESSAGE, readNewsblurCredentials } from "@/server/kit-instagram/lib/newsblurStore";
import { revalidatePath } from "next/cache";
import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { resolveApiKey } from "@/server/kit-instagram/lib/apiKeys";
import {
  fetchUrlText,
  fetchHtmlForLinks,
  extractArticleLinks,
  rewriteToScrapableListingUrl,
  pickRandom,
  newsblurLogin,
  fetchNewsblurStories,
  searchPerplexityTrending,
  structureInstaCandidates,
  type InstaCandidateDraft,
} from "@/server/kit-instagram/lib/ai/collector";
import type { InstaSourceType } from "@/server/kit-instagram/types/database.types";

export interface CollectState {
  error?: string;
  success?: boolean;
  count?: number;
}

async function insertCandidates(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  sourceType: InstaSourceType,
  sourceInput: string,
  drafts: InstaCandidateDraft[],
) {
  // 한 배치로 여러 건을 insert하면 DB가 모든 행에 동일한 트랜잭션 시각을 created_at으로
  // 부여해서, "최신 생성 순" 정렬(created_at desc)이 배치 내에서는 순서를 보장하지 못한다.
  // 배치 내 순서(=생성 순서)를 유지하도록 1ms씩 차이 나는 타임스탬프를 명시적으로 부여한다.
  const now = Date.now();
  const { error } = await supabase.from("insta_candidates").insert(
    drafts.map((d, i) => ({
      user_id: userId,
      source_type: sourceType,
      source_input: sourceInput,
      title: d.title,
      caption: d.caption,
      hashtags: d.hashtags ?? [],
      keywords: d.keywords ?? [],
      created_at: new Date(now - i).toISOString(),
    })),
  );
  if (error) throw new Error(error.message);
}

// 목록 페이지로 볼지 가르는 기준(링크 수). 뽑는 건수와는 별개다.
const CATEGORY_PAGE_MIN_LINKS = 3;
// 한 번에 모으는 게시글 주제 수(세 방식 공통). 주인님 지시로 3건 → 5건(2026-12-06).
// 후보 하나당 900~1400자라 5건이면 출력이 길어진다. structureInstaCandidates의 출력 토큰 상한을
// 함께 올렸다(collector.ts). 글이 5건보다 적으면 있는 만큼만 만든다.
const COLLECT_COUNT = 5;

/**
 * 방식 1: HTTP — 주어진 URL이 특정 게시글이면 그 글로 게시글 주제 1건을,
 * 여러 게시글이 나열된 카테고리/목록 페이지(예: 네이버 뉴스 섹션)면
 * 그중 무작위 최대 5건을 골라 각각 게시글 주제를 생성한다.
 */
export async function collectFromHttpAction(
  _prevState: CollectState,
  formData: FormData,
): Promise<CollectState> {
  const user = await requireProgramAccess();
  const url = String(formData.get("url") ?? "").trim();
  if (!url) return { error: "URL을 입력해주세요." };

  try {
    const supabase = await createClient();
    const apiKey = await resolveApiKey(supabase, user.id, "openai");
    const listingUrl = rewriteToScrapableListingUrl(url);
    const html = await fetchHtmlForLinks(listingUrl);
    const links = extractArticleLinks(html, listingUrl);

    if (links.length >= CATEGORY_PAGE_MIN_LINKS) {
      // 카테고리/목록 페이지로 판단 → 무작위 게시글 몇 건을 골라 각각 본문을 가져온다.
      const picked = pickRandom(links, COLLECT_COUNT);
      const articles = await Promise.all(
        picked.map(async (link) => {
          try {
            const text = await fetchUrlText(link.url, 2500);
            return { ...link, text };
          } catch {
            return null;
          }
        }),
      );
      const valid = articles.filter((a): a is { url: string; title: string; text: string } => !!a);
      if (valid.length === 0) {
        return { error: "선택된 게시글 내용을 가져오지 못했습니다." };
      }

      const rawText = valid
        .map((a, i) => `[${i + 1}] ${a.title}\n${a.text}\n출처: ${a.url}`)
        .join("\n\n");
      const drafts = await structureInstaCandidates({ rawText, maxItems: valid.length, apiKey: apiKey ?? "" });
      await insertCandidates(supabase, user.id, "http", url, drafts);
      revalidatePath("/admin/automation/instagram/candidates");
      return { success: true, count: drafts.length };
    }

    // 개별 게시글 페이지
    const text = await fetchUrlText(url);
    const drafts = await structureInstaCandidates({ rawText: text, maxItems: 1, apiKey: apiKey ?? "" });
    await insertCandidates(supabase, user.id, "http", url, drafts);
    revalidatePath("/admin/automation/instagram/candidates");
    return { success: true, count: drafts.length };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "알 수 없는 오류가 발생했습니다." };
  }
}

/** 방식 2: RSS(NewsBlur) — 연결된 NewsBlur 계정에서 선택한 구독 피드의 최근 글로 게시글 주제 후보를 생성한다. */
export async function collectFromRssAction(
  _prevState: CollectState,
  formData: FormData,
): Promise<CollectState> {
  const user = await requireProgramAccess();
  const feedId = String(formData.get("feedId") ?? "").trim();
  const feedTitle = String(formData.get("feedTitle") ?? "").trim();
  if (!feedId) return { error: "구독 피드를 선택해주세요." };

  try {
    const supabase = await createClient();
    // 이식: 암호화 저장된 비밀번호를 서버에서만 풀어 쓴다(newsblurStore)
    const account = await readNewsblurCredentials(user.id);
    if (account.status === "none") return { error: "먼저 NewsBlur 계정을 연결해주세요." };
    if (account.status === "needs_reconnect") return { error: NEWSBLUR_RECONNECT_MESSAGE };

    const apiKey = await resolveApiKey(supabase, user.id, "openai");
    const sessionCookie = await newsblurLogin(account.username, account.password);
    const items = await fetchNewsblurStories(sessionCookie, feedId, COLLECT_COUNT);
    if (items.length === 0) return { error: "가져올 글이 없습니다." };

    const rawText = items
      .map((item, i) => `[${i + 1}] ${item.title}\n${item.text}\n출처: ${item.link}`)
      .join("\n\n");
    const drafts = await structureInstaCandidates({ rawText, maxItems: items.length, apiKey: apiKey ?? "" });
    await insertCandidates(supabase, user.id, "rss", feedTitle || feedId, drafts);
    revalidatePath("/admin/automation/instagram/candidates");
    return { success: true, count: drafts.length };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "알 수 없는 오류가 발생했습니다." };
  }
}

/** 방식 3: Perplexity — 시드 주제로 현재 트렌딩 앵글을 찾아 게시글 주제 후보를 생성한다. */
export async function collectFromPerplexityAction(
  _prevState: CollectState,
  formData: FormData,
): Promise<CollectState> {
  const user = await requireProgramAccess();
  const topic = String(formData.get("topic") ?? "").trim();
  if (!topic) return { error: "주제를 입력해주세요." };

  try {
    const supabase = await createClient();
    const perplexityKey = await resolveApiKey(supabase, user.id, "perplexity");
    const openaiKey = await resolveApiKey(supabase, user.id, "openai");
    const trendText = await searchPerplexityTrending(topic, perplexityKey ?? "");
    const drafts = await structureInstaCandidates({ rawText: trendText, maxItems: COLLECT_COUNT, apiKey: openaiKey ?? "" });
    await insertCandidates(supabase, user.id, "perplexity", topic, drafts);
    revalidatePath("/admin/automation/instagram/candidates");
    return { success: true, count: drafts.length };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "알 수 없는 오류가 발생했습니다." };
  }
}

export async function deleteCandidateAction(formData: FormData) {
  const user = await requireProgramAccess();
  const id = String(formData.get("id") ?? "");
  const supabase = await createClient();

  await supabase.from("insta_candidates").delete().eq("user_id", user.id).eq("id", id);

  revalidatePath("/admin/automation/instagram/candidates");
}
