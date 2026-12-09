/**
 * POST /api/participations/:id/payment-report — 회원 "입금했어요"(관리자 확인 요청, 입금 완료 아님). 본문: { expected_version, member_note? }.
 * member_note는 보낸 사람 이름 같은 짧은 메모(200자). 계좌번호 같은 금융 원문은 받지 않는다(화면 안내).
 */
import { reportPayment } from "@/server/participations/service";
import { badBody, guardMember, intField, optStrField, outcomeResponse, readJsonObject } from "@/server/participations/member-http";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardMember(request, "write");
  if (!("userId" in guard)) return guard;
  const body = await readJsonObject(request);
  if (!body) return badBody();
  const { id } = await context.params;
  return outcomeResponse(
    await reportPayment({ userId: guard.userId, orderId: id, expectedVersion: intField(body.expected_version), memberNote: optStrField(body.member_note) }),
  );
}
