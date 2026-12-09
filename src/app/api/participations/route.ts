/**
 * POST /api/participations — 회원 신청(총괄 계획 19.3). 본문: { campaign_id, quantity, idempotency_key, policy_version }.
 * 실거래 스위치(환경 변수 TRANSACTIONS_ENABLED=on)가 꺼져 있으면 503 TRANSACTIONS_DISABLED.
 * 회원 번호는 세션에서만. 가격·재고·1인 상한·72시간 예약·입금 기한은 DB 함수 participation_apply가 다시 판단한다.
 * 새 신청 201, 같은 요청 번호로 다시 보냄 200(replay). 공통 검사: src/server/participations/member-http.ts
 */
import { applyParticipation } from "@/server/participations/service";
import { badBody, guardMember, intField, outcomeResponse, readJsonObject, strField } from "@/server/participations/member-http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const guard = await guardMember(request, "write");
  if (!("userId" in guard)) return guard;
  const body = await readJsonObject(request);
  if (!body) return badBody();
  const out = await applyParticipation({
    userId: guard.userId,
    campaignId: strField(body.campaign_id),
    quantity: intField(body.quantity),
    idempotencyKey: strField(body.idempotency_key),
    policyVersion: strField(body.policy_version),
  });
  return outcomeResponse(out, true);
}
