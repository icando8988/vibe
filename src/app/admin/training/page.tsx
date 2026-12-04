import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import { getTrainingAdminOverview } from "@/server/training/admin";
import { PageMain } from "../../_components/page-main";
import { TrainingAdminView } from "./_view/training-admin-view";
import {
  approveTrainingSnapshotAction, clearTrainingEntryAction, rejectTrainingSnapshotAction, republishTrainingAction,
  setTrainingEntryAction, setTrainingStartDateAction, withdrawTrainingAction,
} from "./actions";

/**
 * HOME-08 훈련 기록 관리(F2). 관리자 확인과 조회는 B2 getTrainingAdminOverview()가 한다(승인된 관리자 + DB 함수 재확인).
 * 화면은 그 결과만 그리고 서버 동작 7개(B2 actions.ts)를 양식에 잇는다. 이 파일은 DB·서비스 키를 직접 쓰지 않는다.
 */
export const metadata: Metadata = { title: "훈련 기록 관리", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const ACTIONS = {
  setEntry: setTrainingEntryAction,
  clearEntry: clearTrainingEntryAction,
  setStartDate: setTrainingStartDateAction,
  approve: approveTrainingSnapshotAction,
  reject: rejectTrainingSnapshotAction,
  withdraw: withdrawTrainingAction,
  republish: republishTrainingAction,
};

export default async function AdminTrainingPage({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
  const [result, params] = await Promise.all([getTrainingAdminOverview(), searchParams]);
  const notice = typeof params.notice === "string" ? params.notice : null;

  if (result.status !== "ok") {
    return (
      <PageMain title="훈련 기록 관리" keepAll>
        {result.status === "denied" ? (
          <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
            <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo: "/admin/training" } }}>로그인</Link>
          </StatusNotice>
        ) : result.status === "not_ready" ? (
          <StatusNotice tone="warning" title="저장소 연결이 아직 준비되지 않았습니다">
            <p>연결 설정이 끝나면 이 화면을 쓸 수 있습니다.</p>
          </StatusNotice>
        ) : (
          <StatusNotice tone="error" title="훈련 기록을 불러오지 못했습니다">
            <p>페이지를 새로고침해 다시 시도하세요.</p>
          </StatusNotice>
        )}
      </PageMain>
    );
  }

  return (
    <PageMain title="훈련 기록 관리" keepAll>
      <p><Link className="ds-text-link" href="/admin">관리로 돌아가기</Link></p>
      <TrainingAdminView overview={result.data} actions={ACTIONS} notice={notice} />
    </PageMain>
  );
}
