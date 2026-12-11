import type { Metadata } from "next";
import { ChallengerProfile } from "../../components/challenger-profile";
import { ChallengeTopics } from "../../components/challenge-topics";
import { StatusNotice } from "../../components/status-notice";
import { visibleProfile } from "../../lib/content/challenger-profile";
import { DEPARTURE_DATE_TBD_LABEL } from "../../lib/domain/departure-countdown";
import { PageMain } from "../_components/page-main";

export const metadata: Metadata = { title: "도전 이야기" };

/** HOME-05: 승인된 항목만 보인다(challenger-profile.ts 관문). 승인 0건이면 기존 준비 중 안내를 그대로 둔다. */
export default function AboutPage() {
  const profile = visibleProfile();
  return (
    <PageMain eyebrow="도전 계획" title="도전 이야기" keepAll>
      {profile.state === "none" ? (
        <StatusNotice title="소개 자료를 준비 중입니다">
          <p>도전자 소개·사진·이력은 공개 동의와 사실 확인을 마친 자료가 들어오면 표시합니다.</p>
        </StatusNotice>
      ) : (
        <ChallengerProfile profile={profile} />
      )}
      <h2>출발 계획</h2>
      <p>
        출발 예정일은{" "}
        <strong>
          <span className="ds-date-tbd">{DEPARTURE_DATE_TBD_LABEL}</span>
          <span className="ds-visually-hidden">(미정)</span>
        </strong>
        입니다. 날짜가 정해지면 바꿔 표시하며, 사이트 공개일과는 별개입니다.
      </p>
      <p>
        이동 거리는 자전거·항공·선박을 나누어 관리할 예정입니다. 구간별 경로 자료가 들어오기 전에는 지도나 경로를 만들어 보여주지
        않으며, 계획 수치는 기록 인증의 근거가 아닙니다.
      </p>
      <ChallengeTopics />
    </PageMain>
  );
}
