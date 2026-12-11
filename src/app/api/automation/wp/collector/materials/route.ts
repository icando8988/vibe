import type { NextRequest } from "next/server";
import { z } from "zod";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { createAdminClient } from "@/kits/wp/lib/supabase/admin";
import { sameOrigin, noStoreJson as reply } from "@/kits/wp/lib/requestGuard";
import { editCollected, listCollected, loadCollected, SourceError } from "@/kits/wp/lib/collector/collectedMaterials";
import { MEMBER_MISMATCH_MESSAGE, expectedMemberBlocked } from "@/kits/wp/lib/collector/expectedMember";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

/** 글감 보관함 목록(최근 500건) · ?id= 이면 그 글감 하나(원고 만들기용: 남의 것 404, 만료 410) */
export async function GET(request: NextRequest) {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return reply({ error: access.error }, access.status);
  if (expectedMemberBlocked(request, access.user.id, false)) return reply({ error: MEMBER_MISMATCH_MESSAGE, code: "member_mismatch" }, 409);
  const admin = createAdminClient();
  const id = request.nextUrl.searchParams.get("id");
  if (id !== null) {
    try {
      const { candidate } = await loadCollected(admin, access.user.id, id);
      return reply({ candidate });
    } catch (e) {
      if (e instanceof SourceError) return reply({ error: e.message, code: e.code }, e.status);
      return reply({ error: "글감을 불러오지 못했습니다." }, 503);
    }
  }
  try { return reply({ candidates: await listCollected(admin, access.user.id) }); }
  catch { return reply({ error: "서버 글감 목록을 불러오지 못했습니다. 다시 열어 주세요." }, 503); }
}

const changeSchema = z.object({
  id: z.string().uuid(), revision: z.string().datetime({ offset: true }), delete: z.boolean().optional(),
  fields: z.object({ title: z.string().trim().min(1).max(300), content: z.string().max(6000), category: z.string().max(100), status: z.enum(["ready", "used"]), is_archived: z.boolean() }).strict().optional(),
}).strict().refine((change) => change.delete === true ? !change.fields : Boolean(change.fields));

/** 글감 수정·삭제(여러 건 한 번에 — 저장 버전이 다르면 전체 취소) */
export async function PATCH(request: NextRequest) {
  if (!sameOrigin(request)) return reply({ error: "잘못된 요청입니다." }, 403);
  const access = await checkProgramAccessApi();
  if (!access.allowed) return reply({ error: access.error }, access.status);
  let parsed;
  try { parsed = z.object({ changes: z.array(changeSchema).min(1).max(500) }).strict().safeParse(await request.json()); }
  catch { return reply({ error: "수정 요청 형식을 확인해 주세요." }, 400); }
  if (!parsed.success) return reply({ error: "제목·요약 또는 글감 저장 버전을 확인해 주세요." }, 400);
  const admin = createAdminClient();
  const r = await editCollected(admin, access.user.id, parsed.data.changes);
  if (r === "conflict") return reply({ error: "글감이 다른 탭에서 변경됐거나 만료됐습니다. 목록을 다시 열어 비교해 주세요. 이번 수정은 저장하지 않았습니다." }, 409);
  if (r === "error") return reply({ error: "글감 저장 결과를 확인하지 못했습니다. 같은 수정 전에 목록을 다시 열어 결과를 확인해 주세요." }, 503);
  try { return reply({ success: true, candidates: await listCollected(admin, access.user.id) }); }
  catch { return reply({ error: "수정 후 목록을 확인하지 못했습니다. 다시 열어 결과를 확인해 주세요." }, 503); }
}
