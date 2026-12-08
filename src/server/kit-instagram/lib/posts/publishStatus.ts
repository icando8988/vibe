// "publishing" 상태에서 서버 함수가 타임아웃/크래시로 죽으면 영원히 이 상태에 멈출 수 있다.
// 반대로 아직 정상적으로 처리 중인 요청까지 "멈춘 것"으로 취급하면 진행 중인 게시 위에 같은 요청을 한 번 더 쏘게 되어
// 인스타그램에 중복 게시될 위험이 있다. 그래서 updated_at 기준으로 이 시간이 지난 "publishing" 건만 멈춘 것으로 본다.
// 기준(BE-INSTA-PUBLISH-SAFETY R2): 게시를 부르는 경로 중 가장 긴 실행 한도는 예약 실행 300초(상세 화면은 120초) — 그보다 여유 있게 360초.
// 멈춘 글은 마지막 게시를 보냈는지 알 수 없으므로 바로 다시 게시하지 않고, 결과 확인 필요(publish_unknown)와 같이
// "인스타그램에서 확인 뒤 한 번 다시 게시"로만 처리한다.
export const PUBLISH_STUCK_THRESHOLD_MS = 360_000;

export function isPublishStuck(status: string, updatedAt: string): boolean {
  if (status !== "publishing") return false;
  return Date.now() - new Date(updatedAt).getTime() > PUBLISH_STUCK_THRESHOLD_MS;
}
