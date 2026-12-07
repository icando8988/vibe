import { NextResponse } from "next/server";
import { authorize } from "@/server/kit-instagram/lib/cardnews/apiGuard";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { COLLECTED_LIST_LIMIT, toCollectedItem, type CollectedRow } from "@/server/kit-instagram/lib/cardnews/collected";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

// 📥 수집 콘텐츠 불러오기(2026-12-07): 회원 본인이 「게시글 주제 수집」에서 모은 글 목록만 돌려준다.
// 로그인 세션 클라이언트(RLS: 관리자 + 본인 user_id)에 user_id 조건을 한 번 더 건다. AI 호출·저장 없음.
export async function GET() {
  try {
    const gate = await authorize();
    if (!gate.ok) return gate.response;

    const supabase = await createClient();
    const { data, error } = await supabase
      .from("insta_candidates")
      .select("id, source_type, title, caption, created_at")
      .eq("user_id", gate.auth.user.id)
      .order("created_at", { ascending: false })
      .limit(COLLECTED_LIST_LIMIT);
    if (error) {
      console.error("collected list error:", String(error.message ?? "").slice(0, 200));
      return NextResponse.json({ error: "수집한 글을 불러오지 못했습니다. 잠시 뒤 다시 시도해주세요." }, { status: 500 });
    }
    return NextResponse.json({ items: ((data ?? []) as CollectedRow[]).map(toCollectedItem) });
  } catch (err) {
    console.error("collected error:", String((err as Error)?.message ?? "").slice(0, 200));
    return NextResponse.json({ error: "수집한 글을 불러오지 못했습니다. 잠시 뒤 다시 시도해주세요." }, { status: 500 });
  }
}
