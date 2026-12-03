/**
 * 이메일 변경 결과 안내 — 순수, 시험 대상. Backend 계약 BE-EMAIL-CHANGE-CONTRACT 2절 notice 8종 + email_change_partial.
 * current_required·current_wrong·rate_limited는 비밀번호 변경과 같은 코드라 각 화면의 기존 문구를 그대로 쓴다.
 * 이미 쓰는 주소도 email_change_failed로 묶여 오므로 문구에 가입 여부를 드러내는 말을 넣지 않는다.
 * 운영은 안전한 이메일 변경(지금 주소·새 주소 양쪽 확인)을 켠다(Claude-master msg_e291313ccb96). 새 주소만 말하는 문장을 두지 않는다.
 */
export const EMAIL_CHANGE_NOTICES = {
  email_change_sent: "지금 주소와 새 주소로 확인 메일을 보냈습니다. 두 메일의 링크를 모두 눌러야 이메일이 바뀝니다.",
  email_change_confirmed: "이메일을 바꿨습니다.",
  // 안전한 이메일 변경: 두 링크 중 하나만 누른 상태(Backend 콜백 보완 msg_762142e8033c, Claude-master msg_963ca01b2002)
  email_change_partial: "한 주소의 확인이 끝났습니다. 다른 주소로 온 메일의 링크도 눌러야 바뀝니다.",
  invalid_email: "새 이메일 주소를 확인해 주세요.",
  same_email: "지금 쓰는 이메일과 같은 주소입니다.",
  email_change_failed: "이메일을 바꾸지 못했습니다. 주소를 확인하고 잠시 후 다시 시도해 주세요.",
} as const;

export const EMAIL_CHANGE_SUCCESS = ["email_change_sent", "email_change_confirmed", "email_change_partial"] as const;
