import type { NextRequest } from "next/server";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { createAdminClient } from "@/kits/wp/lib/supabase/admin";
import { sameOrigin, noStoreJson as json } from "@/kits/wp/lib/requestGuard";
import { listCategories, saveCategories } from "@/kits/wp/lib/collector/categories";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

export async function GET() {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  const r = await listCategories(createAdminClient(), access.user.id);
  return json(r.body, r.status);
}

/** 분류 목록 전체 저장(순서·이름 변경·삭제 포함) */
export async function PUT(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: "잘못된 요청입니다." }, 403);
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  const body = await request.json().catch(() => null);
  const r = await saveCategories(createAdminClient(), access.user.id, body);
  return json(r.body, r.status);
}
