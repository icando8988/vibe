/**
 * 쓰레드 예약 글 「마감 미룸 n/3」 표시 규칙(R1B에서 만든 것을 R2B에서 떼어 냄, Claude-master msg_b995c7dbfc0c).
 * 서버 전용(server-only)이 아닌 순수 파일이라 화면(글 상세의 미룸 안내)에서도 같은 규칙으로 읽을 수 있다.
 * 예약 실행(kit-dispatch.ts)은 이 파일을 가져다 쓴다. 동작은 R1B와 같다.
 */
export const KIT_MAX_DEADLINE_DEFERRALS = 3;
export const KIT_DEFERRAL_GIVE_UP_MESSAGE =
  "영상 처리가 오래 걸려 예약 실행 시간 안에 게시하지 못했습니다(3번 미룸). 게시는 보내지 않았으니 다시 예약하거나 지금 게시해 주세요.";
/** 예약 글 조회에서 표시 있는 글만 고르는 like 조건 */
export const DEFERRAL_MARK_LIKE = "[마감 미룸 %";
const DEFERRAL_MARK = /^\[마감 미룸 (\d+)\/\d+\]/;

export function deferralMessage(count: number): string {
  return `[마감 미룸 ${count}/${KIT_MAX_DEADLINE_DEFERRALS}] 미디어 처리가 오래 걸려 게시를 보내지 않고 다음 예약 실행으로 미뤘습니다.`;
}

/** error_message 앞머리의 미룸 횟수. 표시가 없거나 모양이 다르면 0 */
export function deferralCount(errorMessage: unknown): number {
  const m = typeof errorMessage === "string" ? DEFERRAL_MARK.exec(errorMessage) : null;
  return m ? Number(m[1]) : 0;
}
