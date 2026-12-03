import { Fragment } from "react";

/**
 * ADMIN-EMAIL-WRAP(Design): 좁은 화면에서 메일 주소가 글자 아무 자리("longnam|e", "co|m")에서 끊기지 않게 한다.
 * - 화면: "@" 뒤와 모든 "." 뒤(아이디 안 점 포함)에만 줄바꿈 자리(<wbr />)를 둔다. 보이는 글자는 주소 그대로다.
 *   아이디 안 점 뒤까지 두는 이유: 아이디가 긴 주소("applicant.longname@")는 도메인 점만으로는 160~206px에서 글자 끊김이 남는다.
 * - 낭독: <wbr>로 글이 조각나면 낭독이 끊길 수 있어, 온전한 주소 한 덩어리를 숨김 글로 따로 두고 화면 글은 aria-hidden으로 감춘다.
 * - 끊을 자리가 하나도 없는 아주 긴 조각은 기존 overflow-wrap 규칙이 마지막으로 받는다(넘침 방지).
 */
export function EmailText({ email, srPrefix = "" }: { email: string; srPrefix?: string }) {
  const pieces = splitEmail(email);
  return (
    <>
      <span className="ds-visually-hidden">{`${srPrefix}${email}`}</span>
      <span aria-hidden="true">
        {pieces.map((piece, i) => (
          <Fragment key={i}>
            {piece}
            {i < pieces.length - 1 ? <wbr /> : null}
          </Fragment>
        ))}
      </span>
    </>
  );
}

/** "@" 뒤와 "." 뒤에서 자른 조각. 이어 붙이면 원래 주소와 같다. */
export function splitEmail(email: string): string[] {
  return email.split(/(?<=[@.])/).filter((p) => p.length > 0);
}
