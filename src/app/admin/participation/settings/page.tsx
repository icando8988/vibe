import type { Metadata } from "next";
import { StatusNotice } from "@/components/status-notice";
import { listBankAccounts } from "@/server/participations/admin-service";
import { saveBankAccountAction, setLiveSwitchAction } from "../actions";
import { PpActionForm } from "../_view/action-form";
import { kst, parseBankAccounts, type BankAccount } from "../_view/labels";
import { DoneNotice, liveState, participationGate, PpBadge, SubMain } from "../_view/shell";

/**
 * 입금 계좌와 실거래 스위치(FRONT-PARTICIPATION-ADMIN-R3, Backend R2 설정 함수).
 * - 두 스위치(배포 설정 TRANSACTIONS_ENABLED, DB 즉시 끄기)가 꺼져 있어도 이 화면은 동작한다(켜기 전에 계좌를 넣고, 꺼진 뒤 다시 켜야 하므로).
 * - 배포 설정은 화면에서 바꾸지 않고 상태만 보인다. DB 스위치 켜기는 배포 설정이 켜져 있고 주인님 승인 확인 칸이 있어야 보낸다(서버 동작도 다시 확인). 끄기는 언제나 바로.
 * - 관리자는 계좌 전체 번호를 본다(회원 화면에는 입금할 차례에만 보임).
 */
export const metadata: Metadata = { title: "입금 계좌와 실거래 스위치", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "입금 계좌와 실거래 스위치";
const HINT = (t: string) => <span className="ds-pp-hint">({t})</span>;

function AccountFields({ a }: { a?: BankAccount }) {
  return (
    <>
      <label>은행 {HINT("1~40자")}<input name="bankName" type="text" maxLength={40} autoComplete="off" defaultValue={a?.bankName} required /></label>
      <label>계좌번호 {HINT("숫자와 하이픈, 6~40자")}<input name="accountNumber" type="text" inputMode="numeric" maxLength={40} autoComplete="off" defaultValue={a?.accountNumber} required /></label>
      <label>예금주 {HINT("1~40자")}<input name="holderName" type="text" maxLength={40} autoComplete="off" defaultValue={a?.holderName} required /></label>
      <label className="ds-pp-check"><input type="checkbox" name="active" defaultChecked={a ? a.active : true} /> <span>사용 중</span></label>
      <label className="ds-pp-check"><input type="checkbox" name="isDefault" defaultChecked={a ? a.isDefault : false} /> <span>사이트 기본 계좌로 쓰기(이전 기본은 풀림)</span></label>
      <label>바꾸는 사유 {HINT("1~500자, 운영 기록에 남음")}<textarea name="reason" maxLength={500} required /></label>
    </>
  );
}

function AccountRow({ a }: { a: BankAccount }) {
  const updated = kst(a.updatedAt);
  return (
    <li className="ds-pp-order">
      <div className="ds-pp-who"><strong>{a.bankName}</strong><span>{a.holderName}</span></div>
      <p className="ds-pp-account-number">{a.accountNumber}</p>
      <div className="ds-pp-states">
        {a.isDefault ? <PpBadge badge={{ text: "사이트 기본", tone: "ok" }} /> : null}
        <PpBadge badge={a.active ? { text: "사용 중", tone: "plain" } : { text: "쉬는 중", tone: "off" }} />
      </div>
      <p className="ds-pp-when">
        {a.openCampaigns > 0 ? `진행 중 캠페인 ${a.openCampaigns}곳이 이 계좌를 씁니다.` : "이 계좌를 정해 둔 진행 중 캠페인은 없습니다."}
        {updated ? ` 마지막 변경 ${updated}.` : ""}
      </p>
      <div className="ds-pp-acts">
        <details className="ds-pp-act"><summary>계좌 고치기</summary>
          <PpActionForm action={saveBankAccountAction} hidden={{ accountId: a.id }}>
            <AccountFields a={a} />
            {a.openCampaigns > 0 ? <p>진행 중 캠페인이 쓰는 계좌는 쉬게 할 수 없습니다. 캠페인 계좌를 먼저 바꿔 주세요.</p> : null}
            <button className="ds-button ds-button--primary" type="submit">저장</button>
          </PpActionForm>
        </details>
      </div>
    </li>
  );
}

export default async function ParticipationSettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
  const sp = await searchParams;
  const gate = await participationGate(TITLE, "/admin/participation/settings", false);
  if ("page" in gate) return gate.page;

  const [state, accountsResult] = await Promise.all([liveState(gate.actorId), listBankAccounts({ actorId: gate.actorId })]);
  const accounts = accountsResult.ok ? parseBankAccounts(accountsResult.detail) : null;
  const hasDefault = accounts ? accounts.items.some((a) => a.isDefault && a.active) : false;
  const dbOn = state.sw?.liveEnabled === true;
  const changed = state.sw ? kst(state.sw.changedAt) : null;

  return (
    <SubMain title={TITLE}>
      <DoneNotice show={sp.notice === "done"} />

      <section className="ds-pp-card" aria-labelledby="pp-live">
        <h2 id="pp-live">실거래 스위치</h2>
        <p><strong>{state.text}</strong></p>
        <dl className="ds-pp-account">
          <dt>배포 설정</dt><dd>{state.env ? "켜짐" : "꺼짐"} <span className="ds-pp-hint">(Vercel 환경 변수, 이 화면에서 바꾸지 않음)</span></dd>
          <dt>DB 스위치</dt>
          <dd>
            {state.sw ? (state.sw.liveEnabled ? "켜짐" : "꺼짐") : "읽지 못함"}
            {changed ? <span className="ds-pp-hint"> ({changed}{state.sw?.changedByName ? `, ${state.sw.changedByName}` : ""})</span> : null}
          </dd>
          {state.sw?.reason ? <><dt>마지막 사유</dt><dd>{state.sw.reason}</dd></> : null}
        </dl>
        {!state.sw ? (
          <StatusNotice tone="error" title="DB 스위치를 읽지 못했습니다"><p>잠시 뒤 다시 열어 주세요. 그동안 회원 신청은 꺼진 것으로 처리됩니다.</p></StatusNotice>
        ) : dbOn ? (
          <details className="ds-pp-act ds-pp-act--danger"><summary>DB 스위치 끄기</summary>
            <PpActionForm action={setLiveSwitchAction} hidden={{ enabled: "off" }}>
              <p>끄면 배포 없이 바로 모든 신청·입금 알림·취소·환불 처리가 멈춥니다. 기록은 그대로 남습니다.</p>
              <label>사유 {HINT("1~500자")}<textarea name="reason" maxLength={500} required /></label>
              <button className="ds-button ds-button--secondary" type="submit">지금 끄기</button>
            </PpActionForm>
          </details>
        ) : !state.env ? (
          <div className="ds-pp-locked">
            <p><strong>배포 설정이 꺼져 있어 켤 수 없습니다.</strong> Vercel 환경 변수를 먼저 켜고 다시 배포한 뒤 여기서 DB 스위치를 켭니다.</p>
            <button className="ds-button ds-button--secondary" type="button" disabled>DB 스위치 켜기</button>
          </div>
        ) : (
          <details className="ds-pp-act ds-pp-act--main"><summary>DB 스위치 켜기</summary>
            <PpActionForm action={setLiveSwitchAction} hidden={{ enabled: "on" }}>
              <p>켜면 회원이 실제 돈을 보내는 신청을 할 수 있습니다.</p>
              {!hasDefault ? <p>사용 중인 사이트 기본 계좌가 없습니다. 아래에서 먼저 계좌를 넣어야 회원이 받는 계좌를 볼 수 있습니다.</p> : null}
              <label>사유 {HINT("1~500자")}<textarea name="reason" maxLength={500} required /></label>
              <label className="ds-pp-check"><input type="checkbox" name="ownerApproved" required /> <span>주인님 승인을 받고 켭니다.</span></label>
              <button className="ds-button ds-button--primary" type="submit">켜기</button>
            </PpActionForm>
          </details>
        )}
      </section>

      <section aria-labelledby="pp-accounts">
        <h2 id="pp-accounts">입금 계좌</h2>
        <p>회원은 입금할 차례에만 받는 계좌를 봅니다. 캠페인에 따로 정한 계좌가 없으면 사이트 기본 계좌가 보입니다.</p>
        {!accountsResult.ok ? (
          <StatusNotice tone="error" title="입금 계좌를 불러오지 못했습니다"><p>{accountsResult.message}</p></StatusNotice>
        ) : accounts && accounts.items.length > 0 ? (
          <ul className="ds-pp-orders">{accounts.items.map((a) => <AccountRow key={a.id} a={a} />)}</ul>
        ) : (
          <p className="ds-muted">아직 넣은 계좌가 없습니다.</p>
        )}
        <div className="ds-pp-acts">
          <details className="ds-pp-act ds-pp-act--main"><summary>계좌 더하기</summary>
            <PpActionForm action={saveBankAccountAction} hidden={{ accountId: "" }}>
              <AccountFields />
              <button className="ds-button ds-button--primary" type="submit">계좌 더하기</button>
            </PpActionForm>
          </details>
        </div>
      </section>
    </SubMain>
  );
}
