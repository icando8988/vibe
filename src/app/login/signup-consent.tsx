import Link from "next/link";
import { Dots } from "@/components/policy-draft";
import { SIGNUP_CONSENT_CHECKED, SIGNUP_CONSENT_FIELDS } from "./signup-consent-guard";

/*
 * 가입 동의 칸 A안(주인님 12-02 "A안으로 해", Design 시안 9KcebRzfpe9TZyUYhA4D96).
 * - 안내 줄은 공개 모양(Master msg_264d881a2e7d): 시안 표시 없이 보통 안내 글, 낭독 연결 id는 signup-consent-note.
 * - 세 칸은 각각 따로 필수(required)다. "모두 동의" 칸은 두지 않는다.
 * - 화면 기준(Design msg_307deb96131b): 칸 20px, 칸과 글 사이 10px, 줄 높이 44px 이상, "필수"는 글 앞, 보기 링크는 오른쪽 한 줄.
 * - 서버 검사 연결(BE-SIGNUP-CONSENT-GUARD-20261202): signUpWithPassword가 hasRequiredSignupConsents로 세 칸이 모두 정확히 "yes" 한 개씩인지
 *   다시 본다. 아니면 가입 요청을 보내지 않고 consent_required 안내로 돌려보낸다. 브라우저 required는 먼저 알려 주는 용도일 뿐이다.
 * - 칸 이름과 체크 값은 서버 판정 파일의 상수를 그대로 쓴다(SIGNUP_CONSENT_FIELDS, SIGNUP_CONSENT_CHECKED). 한쪽만 바뀌어 가입이 모두 막히는 일을 막는다.
 * - 동의 사실은 저장하지 않는다(문서 판·저장 방식 미확정). 공개는 처리방침·약관·공식 문의 메일과 한 묶음으로만 한다(Master 공개 범위 결정).
 */
type ConsentField = { id: string; name: string; label: string; view?: { href: string; text: string } };

const [AGE, TERMS, PRIVACY] = SIGNUP_CONSENT_FIELDS;

export const CONSENT_FIELDS: readonly ConsentField[] = [
  { id: "signup-consent-age", name: AGE, label: "만 14세 이상입니다" },
  { id: "signup-consent-terms", name: TERMS, label: "이용약관에 동의합니다", view: { href: "/terms", text: "약관 보기" } },
  { id: "signup-consent-privacy", name: PRIVACY, label: "개인정보 수집·이용에 동의합니다", view: { href: "/privacy", text: "처리방침 보기" } },
];

export function SignupConsent() {
  return (
    <fieldset className="ds-consent" aria-describedby="signup-consent-note">
      <legend>가입 확인과 동의</legend>
      <p id="signup-consent-note" className="ds-consent-note">
        세 칸을 모두 체크해야 가입할 수 있습니다.
      </p>
      {CONSENT_FIELDS.map((f) => (
        <div className="ds-consent-item" key={f.id}>
          <input type="checkbox" id={f.id} name={f.name} value={SIGNUP_CONSENT_CHECKED} required />
          <label htmlFor={f.id}>
            <span className="ds-consent-req">필수</span>
            {/* 빈칸과 글을 한 문자열로(Tester D1: 따로 두면 서버 렌더가 주석을 끼워 낭독 이름이 "필수만 14세…"가 됐다).
                가운뎃점이 줄 첫머리에 오지 않게 Dots가 점 앞 조각과 점만 nowrap으로 묶는다("수집·"). 점 없는 글은 한 문자열 그대로다. */}
            <Dots text={` ${f.label}`} />
          </label>
          {f.view ? (
            <Link className="ds-consent-view" href={f.view.href} target="_blank" rel="noopener">
              {f.view.text}
              <span className="ds-visually-hidden"> (새 창에서 열림)</span>
            </Link>
          ) : null}
        </div>
      ))}
    </fieldset>
  );
}
