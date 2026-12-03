import { Fragment } from "react";

/**
 * 가운뎃점 줄머리 막기(Design DESIGN-DIST-DASHBOARD-PROFILE-R1-CHECK F4, 12-03 규칙).
 * 점마다 바로 앞 낱말 한 조각과 점을 ds-nowrap으로 묶어 점이 줄 맨 앞에 오지 않게 한다.
 * 낱말 전체를 묶지 않고(좁은 폭 넘침), <wbr>도 쓰지 않는다(낭독 빈칸). 보이는 글자는 입력과 같다.
 */
export function DotText({ text }: { text: string }) {
  const parts = text.split("·");
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => {
        if (i === parts.length - 1) return <Fragment key={i}>{part}</Fragment>;
        const cut = part.lastIndexOf(" ") + 1;
        return (
          <Fragment key={i}>
            {part.slice(0, cut)}
            <span className="ds-nowrap">{part.slice(cut)}·</span>
          </Fragment>
        );
      })}
    </>
  );
}
