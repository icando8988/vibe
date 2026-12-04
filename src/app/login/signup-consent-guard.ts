/**
 * 가입 필수 동의 서버 검사(BE-SIGNUP-CONSENT-GUARD-20261202).
 * - 가입 양식의 필수 동의 칸 세 개(만 14세 이상, 이용약관, 개인정보 수집·이용)가 모두 "체크됨"으로 왔을 때만 true.
 * - 칸 이름과 체크 값은 Front 가입 동의 칸(FRONT-POLICY-CONSENT, value="yes")과 글자 그대로 같다.
 * - 닫힌 쪽으로 판정한다: 빠짐, 빈 값, "on"·"true"·"YES"·" yes" 같은 다른 값, 같은 이름 두 번, 파일 값은 모두 false.
 * - 판정을 통과하면 signUp 사용자 메타데이터로 동의 표시와 문서 판을 보낸다(BE-SIGNUP-CONSENT-RECORD-20261202).
 *   DB가 계정 생성 순간 비공개 표(private.signup_consents)에 기록하고, 같은 값을 Before User Created 훅이 검사한다.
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
 * DB는 1~40자 글자인지만 보고 그대로 기록한다.
 */
export const SIGNUP_CONSENT_VERSION = "draft-20261204";

export type SignupConsentMetadata = {
  signup_consent: { age: true; terms: true; privacy: true; version: string };
};

/** hasRequiredSignupConsents를 통과한 뒤에만 부른다. */
export function signupConsentMetadata(): SignupConsentMetadata {
  return { signup_consent: { age: true, terms: true, privacy: true, version: SIGNUP_CONSENT_VERSION } };
}
