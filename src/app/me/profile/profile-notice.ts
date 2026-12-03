/**
 * 내 정보(/me/profile) 결과 안내 — 순수, 시험 대상. Backend 계약 BE-MEMBER-PROFILE-CONTRACT 2절 notice 11종
 * + 이메일 변경 BE-EMAIL-CHANGE-CONTRACT 2절의 새 코드 5종과 email_change_partial(겹치는 current_required·current_wrong·rate_limited는 같은 문구).
 * 주소의 notice는 허용 목록만 받는다(임의 문자열 렌더 없음). 말투는 관리자 내 정보 화면과 같다.
 */
import { EMAIL_CHANGE_NOTICES, EMAIL_CHANGE_SUCCESS } from "@/components/account/email-change-notice";
import { PASSWORD_MIN } from "@/lib/auth/email-login";

export const MY_PROFILE_NOTICES = {
  saved: "내 정보를 저장했습니다.",
  invalid_name: "이름은 40자 이내로 입력해 주세요.",
  invalid_phone: "휴대폰 번호를 확인해 주세요. 국내 휴대폰 번호(예: 010-1234-5678)만 저장할 수 있습니다.",
  save_failed: "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  password_saved: "비밀번호를 바꿨습니다.",
  current_required: "현재 비밀번호를 입력해 주세요.",
  current_wrong: "현재 비밀번호가 맞지 않습니다.",
  invalid_password: `새 비밀번호는 ${PASSWORD_MIN}자 이상, 현재와 다른 비밀번호로 정해 주세요.`,
  password_mismatch: "새 비밀번호를 두 번 똑같이 입력해 주세요.",
  rate_limited: "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  password_failed: "비밀번호를 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.",
  ...EMAIL_CHANGE_NOTICES,
} as const;

export type MyProfileNoticeKey = keyof typeof MY_PROFILE_NOTICES;
const SUCCESS: readonly MyProfileNoticeKey[] = ["saved", "password_saved", ...EMAIL_CHANGE_SUCCESS];

export function myProfileNotice(raw: unknown): { tone: "info" | "error"; text: string } | null {
  if (typeof raw !== "string" || !Object.hasOwn(MY_PROFILE_NOTICES, raw)) return null;
  const key = raw as MyProfileNoticeKey;
  return { tone: SUCCESS.includes(key) ? "info" : "error", text: MY_PROFILE_NOTICES[key] };
}
