import type { NextRequest } from "next/server";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { createAdminClient } from "@/kits/wp/lib/supabase/admin";
import { getMemberKey } from "@/kits/wp/lib/memberKeys";
import { noStoreJson as json } from "@/kits/wp/lib/requestGuard";
import { MEMBER_MISMATCH_MESSAGE, expectedMemberBlocked } from "@/kits/wp/lib/collector/expectedMember";
import { PerplexityRequestError, perplexityHttpStatus } from "@/kits/wp/lib/collector/perplexityErrors";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

/**
 * 설정 화면 「내 키로 사용 가능 모델 확인」 버튼을 누를 때만. 키·응답은 저장·공유하지 않는다.
 */
export async function GET(request: NextRequest) {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  // 화면이 확인한 회원(머리글)이 반드시 있어야 하고 서버 인증 회원과 같아야 한다 — 키 조회 전에 확인.
  if (expectedMemberBlocked(request, access.user.id, true)) return json({ error: MEMBER_MISMATCH_MESSAGE, code: "member_mismatch" }, 409);
  const key = await getMemberKey(createAdminClient(), access.user.id, "perplexity");
  if (!key) return json({ error: "Perplexity API 키를 먼저 등록해 주세요.", code: "no_key" }, 400);
  try {
    const response = await fetch("https://api.perplexity.ai/orchestrator/v1/models", { method: "GET", headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) {
      const failure = new PerplexityRequestError(response.status, await response.text().catch(() => ""), "orchestrator");
      console.warn("[perplexity] 모델 목록 확인 실패", response.status, failure.code);
      return json({ error: failure.message, code: failure.code }, perplexityHttpStatus(failure.code));
    }
    const data = (await response.json()) as { data?: { id?: unknown }[] };
    const models = (Array.isArray(data?.data) ? data.data : []).map((m) => m?.id).filter((id): id is string => typeof id === "string").slice(0, 300);
    return json({ models });
  } catch {
    return json({ error: "Perplexity 모델 목록을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", code: "upstream" }, 502);
  }
}
