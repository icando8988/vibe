/**
 * 가입 필수 동의 서버 검사(BE-SIGNUP-CONSENT-GUARD-20261202).
 * - 가입 양식의 필수 동의 칸 세 개(만 14세 이상, 이용약관, 개인정보 수집·이용)가 모두 "체크됨"으로 왔을 때만 true.
 * - 칸 이름과 체크 값은 Front 가입 동의 칸(FRONT-POLICY-CONSENT, value="yes")과 글자 그대로 같다.
 * - 닫힌 쪽으로 판정한다: 빠짐, 빈 값, "on"·"true"·"YES"·" yes" 같은 다른 값, 같은 이름 두 번, 파일 값은 모두 false.
 * - 판정을 통과하면 서버가 일회용 동의 근거를 발급해 signUp에 싣는다(signup-consent-token.ts, 묶음 C R3).
 *   Before User Created 훅이 근거를 한 번만 사용 처리하고, DB가 그 근거가 연결된 회원만 동의 기록·자동 활성화한다.
 */
export const SIGNUP_CONSENT_FIELDS = ["consentAge", "consentTerms", "consentPrivacy"] as const;
export const SIGNUP_CONSENT_CHECKED = "yes";

export type ConsentForm = { getAll(name: string): unknown[] };

export function hasRequiredSignupConsents(form: ConsentForm): boolean {
  return SIGNUP_CONSENT_FIELDS.every((name) => {
    const values = form.getAll(name);
    return values.length === 1 && values[0] === SIGNUP_CONSENT_CHECKED;
  });
}

/**
 * 동의 문서 판. 출시 전 주인님이 정한 처리방침·약관 판 값으로 바꾼다(지금은 초안 표시).
 * DB의 private.signup_consent_version()과 같은 배포에서 함께 바꾼다(다르면 근거 발급이 거절된다).
 */
export const SIGNUP_CONSENT_VERSION = "draft-20261204";
