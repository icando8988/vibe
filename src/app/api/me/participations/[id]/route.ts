/**
 * GET /api/me/participations/:id — 회원 본인 신청 한 건(총괄 계획 19.3). 남의 주문·없는 주문은 같은 403 '주문을 찾을 수 없습니다.'
 */
import { listMyParticipations } from "@/server/participations/service";
import { guardMember, listResponse } from "@/server/participations/member-http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardMember(request, "read");
  if (!("userId" in guard)) return guard;
  const { id } = await context.params;
  return listResponse(await listMyParticipations({ userId: guard.userId, orderId: id }), true);
}
