/**
 * 가입 필수 동의 근거 발급(묶음 C R3, BE-SIGNUP-CONSENT-RECORD).
 * - 서버 액션이 동의 세 칸 검사(hasRequiredSignupConsents)를 통과시킨 뒤에만 부른다.
 * - 근거 원문은 무작위 32바이트(base64url 43자). DB에는 sha256 해시만 넘기고, 원문은 signUp 메타데이터로만 Supabase Auth에 간다.
 *   브라우저로는 보내지 않는다(양식·주소·쿠키에 싣지 않음).
 * - 발급은 서버 키(service_role) 클라이언트로만 한다. DB(public.issue_signup_consent)가 판·이메일·만료(15분)를 묶어 저장하고,
 *   Before User Created 훅이 같은 근거·같은 이메일·현재 판·미사용·미만료일 때만 한 번 사용 처리한다.
 * - 이 파일은 서버 액션(actions.ts)에서만 불러온다(화면 파일은 signup-consent-guard만 쓴다).
 */
import { createHash, randomBytes } from "node:crypto";
import { SIGNUP_CONSENT_VERSION } from "./signup-consent-guard";

export const SIGNUP_CONSENT_TOKEN_BYTES = 32;

export type SignupConsentRpcClient = {
  rpc(fn: "issue_signup_consent", args: { p_token_hash: string; p_email: string; p_version: string }): PromiseLike<{ error: unknown }>;
};

export function newSignupConsentToken(): { token: string; tokenHash: string } {
  const token = randomBytes(SIGNUP_CONSENT_TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: createHash("sha256").update(token, "utf8").digest("hex") };
}

/** 발급에 성공하면 근거 원문, 실패하면 null(호출부는 '잠시 뒤 다시' 안내). 오류 원문은 화면·로그로 내보내지 않는다. */
export async function issueSignupConsentToken(client: SignupConsentRpcClient, email: string): Promise<string | null> {
  const { token, tokenHash } = newSignupConsentToken();
  try {
    const { error } = await client.rpc("issue_signup_consent", {
      p_token_hash: tokenHash,
      p_email: email,
      p_version: SIGNUP_CONSENT_VERSION,
    });
    return error ? null : token;
  } catch {
    return null;
  }
}

export type SignupConsentMetadata = { signup_consent_token: string };

/** signUp 메타데이터: 발급받은 근거 하나만 싣는다(동의 표시값은 싣지 않는다 — DB가 표시값을 믿지 않음). */
export function signupConsentMetadata(token: string): SignupConsentMetadata {
  return { signup_consent_token: token };
}
