/**
 * 쓰레드 글 실패 사유 보여 주기(R2B). DB 함수가 적는 영어 문구를 화면에서는 한국어 안내로 바꾼다.
 * DB에 저장된 값은 그대로 둔다(DB 변경 없음). 모르는 문구는 그대로 보여 준다.
 */
const KNOWN: Record<string, string> = {
  // kit_threads_claim_due_posts(12-04): 글 주인이 관리자 자격을 잃어 예약 게시를 멈춤
  "Threads owner is no longer an approved administrator":
    "글 주인의 관리자 권한이 없어 예약 게시를 멈췄습니다. 게시는 보내지 않았습니다. 관리자 권한을 다시 받은 뒤 다시 예약해 주세요.",
  // kit_threads_assert_post_connection: 살아 있는 연결 없이 예약하려 함
  "scheduled Threads post requires an active owned connection":
    "Threads 연결이 끊겼거나 만료되어 예약할 수 없습니다. Threads를 다시 연결한 뒤 예약해 주세요.",
};

export function threadsErrorMessageForDisplay(message: string | null | undefined): string | null {
  if (!message) return null;
  return KNOWN[message.trim()] ?? message;
}
