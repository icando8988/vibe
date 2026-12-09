/**
 * GET /api/me/participations — 로그인한 회원 본인 신청 목록(최근 200건, 최근 순). 남의 주문은 나오지 않는다.
 * 각 행: 책 제목·수량·금액·네 상태·display_status·기한·받은 돈·마지막 입금 알림·환불·can_cancel·can_report_payment.
 */
import { listMyParticipations } from "@/server/participations/service";
import { guardMember, listResponse } from "@/server/participations/member-http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await guardMember(request, "read");
  if (!("userId" in guard)) return guard;
  return listResponse(await listMyParticipations({ userId: guard.userId }), false);
}
