import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "../../../components/status-notice";
import { EmailText } from "@/components/email-text";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { getViewer } from "@/lib/auth/viewer";
import {
  DECISION_LABEL,
  NOTICE_TEXT,
  REASON_MAX,
  STATUS_LABEL,
  decisionsFor,
  parseNotice,
  type RoleRequestRow,
} from "@/server/admin-roles/core";
import { loadRoleRequests } from "@/server/admin-roles/service";
import { PageMain } from "../../_components/page-main";
import { decideRoleRequestAction } from "./actions";

export const metadata: Metadata = { title: "관리자 권한 승인", robots: { index: false, follow: false } };
// 운영 데이터 경로: 정적 생성·공유 캐시 금지
export const dynamic = "force-dynamic";

const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }) : "없음";

function DecisionForm({ row, selfId }: { row: RoleRequestRow; selfId: string }) {
  if (row.userId === selfId) return <p className="ds-muted">자기 계정은 여기서 바꿀 수 없습니다.</p>;
  return (
    <div className="ds-actions">
      {decisionsFor(row.status).map((decision) => {
        const reasonId = `reason-${decision}-${row.userId}`;
        return (
          <form key={decision} action={decideRoleRequestAction} className="ds-editor-fields">
            <input type="hidden" name="userId" value={row.userId} />
            <input type="hidden" name="decision" value={decision} />
            <input type="hidden" name="expectedStatus" value={row.status} />
            {decision === "approve" ? null : (
              <>
                <label htmlFor={reasonId}>{DECISION_LABEL[decision]} 사유</label>
                <input id={reasonId} name="reason" type="text" required maxLength={REASON_MAX} autoComplete="off" />
              </>
            )}
            <button
              type="submit"
              className={decision === "approve" ? "ds-button ds-button--primary" : "ds-button ds-button--danger"}
            >
              {DECISION_LABEL[decision]}
            </button>
          </form>
        );
      })}
    </div>
  );
}

export default async function AdminRolesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  const access = decideDistributionAccess(viewer);
  if (!access.allowed || viewer.kind !== "member") {
    return (
      <PageMain title="관리자 전용">
        <StatusNotice tone="warning" title="관리자 확인이 필요합니다">
          <p>관리자 권한이 필요합니다.</p>
        </StatusNotice>
      </PageMain>
    );
  }

  const params = await searchParams;
  const notice = parseNotice(params.notice);
  const list = await loadRoleRequests();
  // 승인 대기 = pending, active만(거절·정지 제외). 관리 홈 건수와 같은 기준(Master msg_4588d636c1bf 4번, msg_c598fa52a19b)
  const waiting = list.status === "ok" ? list.rows.filter((r) => r.status === "pending" || r.status === "active").length : 0;

  return (
    // 좁은 폭 낱말 가운데 끊김 방지: 관리 홈과 같은 낱말 단위 줄바꿈(Design DESIGN-ADMIN-ROLES-KEEPALL-20261203, 66행 끊김 114→0)
    <PageMain title="관리자 권한 승인" keepAll>
      <p>
        <Link className="ds-text-link" href="/admin">관리 홈으로</Link>
      </p>
      <p className="ds-muted">
        관리자 권한을 요청한 계정만 보입니다. 일반 회원은 메일 인증 뒤 자동으로 활성화되며 여기서 다루지 않습니다.
      </p>
      {notice ? (
        <StatusNotice tone={NOTICE_TEXT[notice].tone} title={notice === "saved" ? "처리 완료" : "처리하지 못했습니다"} announce>
          <p>{NOTICE_TEXT[notice].text}</p>
        </StatusNotice>
      ) : null}
      {list.status !== "ok" ? (
        <StatusNotice tone="warning" title="목록을 불러오지 못했습니다">
          <p>{list.status === "not_ready" ? NOTICE_TEXT.not_ready.text : "잠시 뒤 다시 시도해 주세요."}</p>
        </StatusNotice>
      ) : (
        <>
          <p className="ds-muted">승인 대기 {waiting}건&nbsp;· 전체 {list.rows.length}건</p>
          {list.rows.length === 0 ? (
            <p>관리자 권한을 요청한 계정이 없습니다.</p>
          ) : (
            // .dc-panel·.dc-facts 규칙은 .dc-console 안에서만 걸린다(globals.css). 목록만 감싸 계정 카드에 콘솔 꾸밈을 준다(Design 지적, Master msg_6c8de4889555).
            <div className="dc-console">
            {list.rows.map((row) => (
              <section key={row.userId} className="dc-panel dc-block" aria-label={`${row.email ?? "메일 없음"} 계정`}>
                <dl className="dc-facts">
                  <dt>메일</dt>
                  <dd>{row.email ? <EmailText email={row.email} /> : "없음"}</dd>
                  <dt>상태</dt>
                  <dd>{STATUS_LABEL[row.status]}</dd>
                  <dt>권한 요청</dt>
                  <dd>{dateText(row.roleGrantedAt)}</dd>
                  <dt>메일 인증</dt>
                  <dd>{dateText(row.emailConfirmedAt)}</dd>
                  <dt>마지막 상태 변경</dt>
                  <dd>{dateText(row.statusChangedAt)}</dd>
                </dl>
                <DecisionForm row={row} selfId={viewer.userId.toLowerCase()} />
              </section>
            ))}
            </div>
          )}
        </>
      )}
    </PageMain>
  );
}
