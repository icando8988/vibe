/**
 * POST /api/participations/:id/refund-account — 회원이 환불 받을 계좌를 적음(R3, 주인님 결정 11항).
 * 본문: { bank_name, account_number, holder_name }. 환불이 접수된 본인 주문에만. 서버에서 암호화해 저장하고 관리자만 본다.
 * 응답에는 계좌 원문을 돌려주지 않는다(적은 시각만). 환불이 완료되면 지워진다.
 */
import { submitRefundAccount } from "@/server/participations/service";
import { badBody, guardMember, readJsonObject, refundAccountResponse } from "@/server/participations/member-http";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardMember(request, "write");
  if (!("userId" in guard)) return guard;
  const body = await readJsonObject(request);
  if (!body) return badBody();
  const { id } = await context.params;
  return refundAccountResponse(
    await submitRefundAccount({
      userId: guard.userId,
      orderId: id,
      bankName: body.bank_name,
      accountNumber: body.account_number,
      holderName: body.holder_name,
    }),
  );
}
