import type { NextRequest } from "next/server";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { createAdminClient } from "@/kits/wp/lib/supabase/admin";
import { sameOrigin, noStoreJson as json } from "@/kits/wp/lib/requestGuard";
import { runCollector } from "@/kits/wp/lib/collector/service";
import { MEMBER_MISMATCH_MESSAGE, expectedMemberBlocked } from "@/kits/wp/lib/collector/expectedMember";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "잘못된 요청입니다." }, 403);
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "요청 형식을 확인해 주세요." }, 400);
  // 화면이 확인한 회원과 서버 로그인 회원이 다르면 키 조회·외부 호출 전에 막는다(유료 Perplexity 설정은 필수 확인).
  const action = (body as { action?: unknown }).action;
  if (expectedMemberBlocked(req, access.user.id, action === "perplexity" && (body as { perplexitySetting?: unknown }).perplexitySetting != null)) {
    return json({ error: MEMBER_MISMATCH_MESSAGE, code: "member_mismatch" }, 409);
  }
  const r = await runCollector(createAdminClient(), access.user.id, body);
  if (r.status >= 500) console.error("[collector] 수집 실패", String(action), r.status);
  return json(r.body, r.status);
}
