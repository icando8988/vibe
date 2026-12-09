/**
 * POST /api/participations/:id/cancel — 회원 취소. 본문: { expected_version, reason? }.
 * 입금 전이면 바로 취소(수량 되돌림), 입금 확인 요청·확인 뒤면 취소 요청(관리자 확인·환불 절차). 남의 주문은 403 '주문을 찾을 수 없습니다.'
 */
import { cancelParticipation } from "@/server/participations/service";
import { badBody, guardMember, intField, optStrField, outcomeResponse, readJsonObject } from "@/server/participations/member-http";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardMember(request, "write");
  if (!("userId" in guard)) return guard;
  const body = await readJsonObject(request);
  if (!body) return badBody();
  const { id } = await context.params;
  return outcomeResponse(
    await cancelParticipation({ userId: guard.userId, orderId: id, expectedVersion: intField(body.expected_version), reason: optStrField(body.reason) }),
  );
}
