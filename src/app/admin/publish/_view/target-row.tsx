import Link from "next/link";
import type { HubOutcome, HubTarget, TistoryHandoff } from "@/server/publish-hub/service";
import { cancelAction, prepareTistoryHandoffAction, republishAction, resolveAction, wpCheckAction } from "../actions";
import { HubForm } from "./hub-form";
import { CONTROLS_HREF, targetModel } from "./labels";
import { PhBadge } from "./shell";
import { TistoryHandoffPanel } from "./tistory-handoff";

/**
 * 결과판 한 줄(Design 시안 item.html '결과'). 단추는 서버가 허용하는 경우에만(labels.targetModel = 계약 4절·DB 분기).
 * 처리 상자(details)는 닫힌 채 그린다. 사유·주소 칸은 양식 안에서만 쓰고 기록하지 않는다.
 */
export function TargetRow({ t, itemId, wpDraft, canPrepareHandoff, handoff = null }: { t: HubTarget; itemId: string; wpDraft: boolean; canPrepareHandoff: boolean; handoff?: HubOutcome<TistoryHandoff> | null }) {
  const m = targetModel(t, wpDraft);
  const a = m.actions;
  const base = { itemId, targetId: t.id, expectedVersion: String(t.version) };
  const prepare = canPrepareHandoff && t.platform === "tistory" && t.status === "queued" && !t.scheduledAt && !t.finalSent;
  const hasActs = prepare || a.publish || a.cancel || a.markUrl || a.dismiss || a.approve || a.wpCheck || a.openUrl || m.notice;
  return (
    <li id={`target-${t.platform}`} className={`ds-ph-target${m.rowTone ? ` ds-ph-target--${m.rowTone}` : ""}`}>
      <div className="ds-ph-target-head">
        <h3>{m.name}</h3>
        {m.badges.map((b) => <PhBadge key={b.text} badge={b} />)}
      </div>
      <p>{m.lead}</p>
      {handoff?.ok ? <TistoryHandoffPanel key={handoff.data.packageHash} targetId={t.id} handoff={handoff.data} /> : handoff ? <p role="status">{handoff.message}</p> : null}
      {m.why ? (
        <p className="ds-ph-why">{m.why}{m.switchLink ? <> <Link href={CONTROLS_HREF}>게시 스위치 화면</Link></> : null}</p>
      ) : m.switchLink ? (
        <p className="ds-ph-why"><Link href={CONTROLS_HREF}>게시 스위치 화면</Link></p>
      ) : null}
      {hasActs ? (
        <div className="ds-pp-acts">
          {m.notice ? (
            <div className="ds-notice ds-notice--warning">
              <strong className="ds-notice-title">{m.notice.title}</strong>
              <p>{m.notice.body}</p>
            </div>
          ) : null}
          {a.openUrl ? (
            <a className="ds-ph-link" href={a.openUrl} target="_blank" rel="noopener noreferrer"><span>{`${m.name}에서 열기 `}<span aria-hidden="true">↗</span></span></a>
          ) : null}
          {a.publish ? (
            <HubForm action={republishAction} hidden={{ itemId, platform: t.platform }} className="ds-ph-inline">
              <button className="ds-button ds-button--primary" type="submit">{a.publish}</button>
            </HubForm>
          ) : null}
          {a.wpCheck ? (
            <HubForm action={wpCheckAction} hidden={base} className="ds-ph-inline">
              <button className="ds-button ds-button--primary" type="submit">확인</button>
            </HubForm>
          ) : null}
          {prepare ? (
            <HubForm action={prepareTistoryHandoffAction} hidden={base} className="ds-ph-inline">
              <button className="ds-button ds-button--primary" type="submit">이 글만 인계 준비</button>
              <p className="ds-ph-why">복사하거나 확장에 보낼 내용을 준비합니다. 공개 게시 전 티스토리에서 한 번 더 확인합니다.</p>
            </HubForm>
          ) : null}
          {a.cancel ? (
            <details className="ds-pp-act">
              <summary>취소</summary>
              <HubForm action={cancelAction} hidden={base}>
                <p>보내기 전이라 취소하면 아무것도 올라가지 않습니다.</p>
                <button className="ds-button ds-button--secondary" type="submit">{t.scheduledAt ? "예약 취소" : "발행 취소"}</button>
              </HubForm>
            </details>
          ) : null}
          {a.approve ? (
            <details className="ds-pp-act">
              <summary>다시 보내기 승인</summary>
              <HubForm action={resolveAction} hidden={{ ...base, action: "approve_resend" }}>
                <p>{a.approve}</p>
                <label>사유 <span className="ds-pp-hint">(꼭 적기, 500자까지, 기록에 남습니다)</span>
                  <textarea name="reason" maxLength={500} required />
                </label>
                <button className="ds-button ds-button--secondary" type="submit">승인하고 다시 보내기</button>
              </HubForm>
            </details>
          ) : null}
          {a.markUrl ? (
            <details className="ds-pp-act">
              <summary>주소 적기</summary>
              <HubForm action={resolveAction} hidden={{ ...base, action: "mark_published" }}>
                <label>올라간 글 주소 <span className="ds-pp-hint">(https로 시작)</span>
                  <input type="url" name="externalUrl" inputMode="url" autoComplete="off" required maxLength={2000} pattern="https://.+" />
                </label>
                <p>플랫폼에서 글을 찾아 주소를 붙이면 &quot;올라감&quot;으로 바뀝니다.</p>
                <button className="ds-button ds-button--primary" type="submit">주소 저장</button>
              </HubForm>
            </details>
          ) : null}
          {a.dismiss ? (
            <details className="ds-pp-act">
              <summary>안 올림으로 닫기</summary>
              <HubForm action={resolveAction} hidden={{ ...base, action: "dismiss" }}>
                <p>이 플랫폼에는 올리지 않고 닫습니다. &quot;취소됨&quot;으로 바뀝니다.</p>
                <button className="ds-button ds-button--secondary" type="submit">닫기</button>
              </HubForm>
            </details>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
