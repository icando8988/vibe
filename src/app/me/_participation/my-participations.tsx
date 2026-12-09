/**
 * 내 참여 본문(FRONT-MEMBER-PARTICIPATION). 승인 회원 확인을 마친 화면(/me)만 부른다. userId는 그 화면이 getViewer로 확인한 세션 값.
 * - 실거래 꺼짐: 서버가 DB를 부르지 않고 꺼짐을 돌려준다 → 쉬운 말 안내만(오류 상자 아님).
 * - 다른 실패: 서버 안내 문장을 오류 상자로.
 */
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { listMyParticipations } from "@/server/participations/service";
import { parseMemberOrders, shortfallNeedingAccount } from "./labels";
import { OrderList } from "./order-list";

export function DoneNotice({ show }: { show: boolean }) {
  return show ? (
    <StatusNotice tone="info" title="처리했습니다" announce>
      <p>바뀐 내용이 아래에 나옵니다.</p>
    </StatusNotice>
  ) : null;
}

export function OffNotice() {
  return (
    <StatusNotice tone="warning" title="지금은 참여 신청을 받지 않습니다">
      <p>신청과 입금 기능은 준비만 되어 있고 꺼져 있습니다. 켜지면 신청한 책과 입금 안내가 이 화면에 나옵니다.</p>
    </StatusNotice>
  );
}

export async function MemberParticipations({ userId, done }: { userId: string; done: boolean }) {
  const out = await listMyParticipations({ userId });
  if (!out.ok) {
    return (
      <div className="ds-mp-page">
        {out.code === "TRANSACTIONS_DISABLED" ? (
          <OffNotice />
        ) : (
          <StatusNotice tone="error" title="신청 내역을 불러오지 못했습니다">
            <p>{out.message}</p>
          </StatusNotice>
        )}
      </div>
    );
  }
  const orders = parseMemberOrders(out.items);
  const shortfall = [...new Set(shortfallNeedingAccount(orders))];
  return (
    <div className="ds-mp-page">
      <DoneNotice show={done} />
      {shortfall.length > 0 ? (
        <StatusNotice tone="warning" title="목표에 못 미쳐 취소된 모집이 있습니다">
          <p>
            {shortfall.map((t) => `"${t}"`).join(", ")} 모집이 목표에 못 미쳐 취소되었습니다. 입금하신 돈은 전액 돌려드립니다. 돌려받으실 계좌를 아래 그 책 줄에 적어 주세요.
          </p>
        </StatusNotice>
      ) : null}
      <h2>신청 내역</h2>
      {orders.length === 0 ? (
        <p>
          아직 신청한 책이 없습니다. <Link className="ds-text-link" href="/books">책과 참여 보기</Link>
        </p>
      ) : (
        <OrderList orders={orders} />
      )}
    </div>
  );
}
