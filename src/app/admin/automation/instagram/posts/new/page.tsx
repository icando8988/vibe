import { requireUser } from "@/server/kit-instagram/lib/auth";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { getInstaAccountForUser } from "@/server/kit-instagram/lib/instagram/memberAccount";
import { PostForm } from "@/components/kit-instagram/posts/PostForm";
import { createPostAction } from "@/server/kit-instagram/lib/actions/posts";
import { getRegisteredProviders } from "@/server/kit-instagram/lib/apiKeys";
import { acceptImportImage } from "@/server/kit-instagram/lib/importImage";
import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { IS_STANDALONE } from "@/server/kit-instagram/lib/deployment";

// "즉시 게시" 선택 시 이 페이지의 서버 액션(createPostAction)이 publishPost()까지 호출한다.
// 카드뉴스(캐러셀, 최대 4장)는 이미지마다 컨테이너 생성+FINISHED 대기를 반복해 기본 실행
// 시간 제한을 넘길 수 있어 넉넉하게 늘린다.
// 글 만들기 화면 한도(BE-LOGIN-AI-TIMEOUT R2): 카드뉴스 캡션 90초 뒤 이어쓰기 45초가 붙으면 135초라 180초로 둔다.
// 즉시 게시: 앞 단계(틀 만들기, 처리 완료 기다리기)가 짧으면 마지막 게시(120초) 한도가 먼저 와 결과 모름으로 남는다.
// 앞 단계가 길면(틀 약 95초 + 기다리기 최대 60초 + 마지막 120초) 180초에서 화면이 먼저 끊겨 글이 게시 중으로 남고,
// 6분(PUBLISH_STUCK_THRESHOLD_MS) 뒤 멈춘 글로 잡혀 확인 뒤 다시 게시로만 다룬다(저절로 다시 게시하지 않음).
export const maxDuration = 180;

interface NewPostPageProps {
  searchParams: Promise<{
    topic?: string;
    keywords?: string;
    candidateId?: string;
    caption?: string;
    hashtags?: string;
    // v1.28: 다른 프로그램(4컷 만화)에서 카드뉴스로 넘길 때 형식을 미리 고른다
    postType?: string;
    // v1.47: 감성 글귀 이미지 「인스타에 올리기」 — 회원 본인 폴더(insta-post-images/<본인>/)에 올린 첨부 이미지
    imageUrl?: string;
    // v1.53: AI 상세페이지 자동화에서 넘어온 섹션 이미지(비공개 버킷 안 위치) — 캡션 초안은 기존 caption으로 받음
    from?: string;
    shopImage?: string;
  }>;
}

export default async function NewPostPage({ searchParams }: NewPostPageProps) {
  const user = await requireUser();
  const supabase = await createClient();
  const sp = await searchParams;

  let loadedCaption = sp.caption ?? "";
  let loadedHashtags = sp.hashtags ? sp.hashtags.split(",").map((h) => h.trim()).filter(Boolean) : [];
  let loadedKeywords = sp.keywords ? sp.keywords.split(",").map((k) => k.trim()).filter(Boolean) : [];

  // candidateId나 topic이 제공된 경우 Supabase insta_candidates 테이블에서 기존 생성 콘텐츠 조회.
  // 후보 목록(CandidateList)은 캡션이 길어질 수 있어(900~1400자 이상) URL에 caption/hashtags/
  // keywords를 싣지 않고 candidateId만 넘기므로, 정상 경로에서는 항상 여기서 로드된다.
  if (!loadedCaption && (sp.candidateId || sp.topic)) {
    let query = supabase.from("insta_candidates").select("caption, hashtags, keywords").eq("user_id", user.id);
    if (sp.candidateId) {
      query = query.eq("id", sp.candidateId);
    } else if (sp.topic) {
      query = query.eq("title", sp.topic);
    }
    const { data: cand } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (cand?.caption) {
      loadedCaption = cand.caption;
      loadedHashtags = cand.hashtags ?? [];
      loadedKeywords = cand.keywords ?? [];
    }
  }

  // 이식: 원본 v1.53 상세페이지 키트(shop-detail-images 저장소) 이미지 받기는 뺐다 — 사이트에 그 키트·저장소가 없다.
  const shopImport: { url?: string; error?: string } | null = null as { url?: string; error?: string } | null;
  const importedImageUrl =
    shopImport?.url ?? acceptImportImage(sp.imageUrl, user.id, process.env.NEXT_PUBLIC_SUPABASE_URL);

  const account = await getInstaAccountForUser(supabase, user.id);

  const registeredProviders = await getRegisteredProviders(supabase, user.id);

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-6 text-2xl font-semibold text-slate-100">새 게시글 작성</h1>
      {shopImport?.url && (
        <p className="mb-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          📄 AI 상세페이지 자동화에서 만든 섹션 이미지 1장을 첨부했습니다. 캡션 초안은 상품명·핵심 특징으로 채웠으니, 내용과 해시태그를 다듬어 주세요.
        </p>
      )}
      {shopImport?.error && (
        <p className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          ⚠️ {shopImport.error}
        </p>
      )}
      <PostForm
        action={createPostAction}
        submitLabel="게시물 생성하기"
        mode="create"
        hasInstagramAccount={Boolean(account)}
        registeredProviders={Array.from(registeredProviders)}
        initialPostType={sp.postType === "card_news" ? "card_news" : "feed"}
        initialTopic={sp.topic ?? ""}
        initialKeywords={loadedKeywords}
        initialCaption={loadedCaption}
        initialHashtags={loadedHashtags}
        initialImageUrl={importedImageUrl ?? undefined}
      />
    </div>
  );
}
