import type { Metadata } from "next";
import Link from "next/link";
import type { AdminBandSpec } from "@/components/admin/admin-photo-band";
import { StatusNotice } from "@/components/status-notice";
import { formatTrainingSheetDistance } from "@/lib/content/training-sheet-distance";
import { getTrainingSheetDistance } from "@/server/public-feed/training-sheet-source";
import { loadStravaAdminView } from "@/server/strava/service";
import { getTrainingAdminOverview } from "@/server/training/admin";
import { PageMain } from "../../_components/page-main";
import { StravaPanel } from "./_view/strava-panel";
import { stravaPanelModel, stravaResultNotice } from "./_view/strava-labels";
import { TrainingAdminView } from "./_view/training-admin-view";
import {
  clearTrainingEntryAction, setTrainingEntryAction, setTrainingStartDateAction,
} from "./actions";

/**
 * HOME-08 훈련 기록 관리(F2). 관리자 확인과 조회는 B2 getTrainingAdminOverview()가 한다(승인된 관리자 + DB 함수 재확인).
 * 화면은 그 결과만 그리고 서버 동작 3개(입력·지우기·시작일, B2 actions.ts)를 양식에 잇는다. 12-11 주인님 결정으로 승인·반려·공개 중단·다시 만들기는 잇지 않는다(저장 즉시 홈 공개). 이 파일은 DB·서비스 키를 직접 쓰지 않는다.
 * FRONT-STRAVA-ADMIN: Strava 구역은 Backend loadStravaAdminView()(승인 관리자 + DB 함수 재확인, 다른 관리자는 상태만) 결과만 그린다.
 *   ?strava=코드(Backend 경로가 돌려보내는 허용 목록 값)는 위쪽 한 줄 안내로. Strava 값은 직접 입력 양식에 넘기지 않는다.
 */
export const metadata: Metadata = { title: "훈련 기록 관리", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** 상단 메뉴 '훈련 기록' 첫 화면의 사진 띠(AGY-design 시안 DESIGN-ADMIN-TRAINING-BAND-20261210, 노란선 주행 사진, 사진 위 글 없음). 띠의 h1이 이 화면의 h1이다. */
const TRAINING_BAND: AdminBandSpec = {
  kicker: "훈련 기록",
  photo: "adminTraining",
  position: "55% 40%",
  lead: "출항 전 천 일 훈련 기록과 Strava 연동을 관리합니다.",
};

const ACTIONS = {
  setEntry: setTrainingEntryAction,
  clearEntry: clearTrainingEntryAction,
  setStartDate: setTrainingStartDateAction,
};

export default async function AdminTrainingPage({ searchParams }: { searchParams: Promise<{ notice?: string | string[]; strava?: string | string[] }> }) {
  const [result, params] = await Promise.all([getTrainingAdminOverview(), searchParams]);
  const notice = typeof params.notice === "string" ? params.notice : null;
  const stravaNotice = stravaResultNotice(params.strava);

  if (result.status !== "ok") {
    return (
      <PageMain title="훈련 기록 관리" keepAll band={TRAINING_BAND}>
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

  // 훈련 화면을 쓸 수 있는 관리자에게만 Strava를 읽는다(읽기 실패는 Strava 구역 안 오류 안내, 직접 입력은 그대로).
  const [strava, sheetDistance] = await Promise.all([
    loadStravaAdminView().catch(() => ({ status: "error" }) as const),
    getTrainingSheetDistance(),
  ]);
  return (
    <PageMain title="훈련 기록 관리" keepAll band={TRAINING_BAND}>
      {stravaNotice ? (
        <div className="ds-st-msgs"><StatusNotice tone={stravaNotice.tone} title={stravaNotice.text} announce>{null}</StatusNotice></div>
      ) : null}
      <TrainingAdminView overview={result.data} actions={ACTIONS} notice={notice} sheetKm={formatTrainingSheetDistance(sheetDistance)} strava={<StravaPanel model={stravaPanelModel(strava)} />} />
    </PageMain>
  );
}
