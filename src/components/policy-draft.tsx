import { SITE_CONTACT_EMAIL } from "@/lib/site-contact";
import { Fragment, type ReactNode } from "react";

/**
 * 처리방침·약관·가입 동의 칸 내부 시안 공통 표기(Front task_1cc7e7832306).
 * 근거: Design DESIGN-SIGNUP-PRIVACY-BASELINE-20261202(기본안), DESIGN-PRIVACY-PLACEHOLDER-VALUES-20261202(임시값),
 * 주인님 12-02 "일단 가짜 정보로 등록해 나중에 수정", 가입 동의 칸 "A안으로 해".
 * Master msg_72addd80e0df: 내부 초안으로만 쓴다. 공개·배포·가입 활성화는 하지 않는다.
 * 실제 값이 정해지면 POLICY_TEMP에서 빼서 확정 값으로 옮기고 (임시) 표시를 뗀다.
 */

/**
 * 공식 문의 메일(확정 값, "(임시)" 없음). 근거: DESIGN-PRIVACY-PLACEHOLDER-VALUES-20261202 §1 1번(12-02 갱신, 주인님 직접 지시 "관리자 메일이야"),
 * Master task_54697aee78a2. 처리방침 문의처·보호책임자 연락처, 약관 탈퇴 문의, 꼬리말 문의 줄이 모두 이 값 하나를 쓴다.
 * 공개는 처리방침·약관·필수 동의 세 칸과 한 묶음으로만 한다(Master 공개 범위 결정). 그 전까지 mailto 링크는 만들지 않는다.
 */
export const POLICY_CONTACT_EMAIL = SITE_CONTACT_EMAIL; // 값은 src/lib/site-contact.ts 한 곳(Master msg_2104c259ceb4)

/**
 * 개인정보 보호책임자 성명(확정 값, "(임시)" 없음). 근거: DESIGN-PRIVACY-PLACEHOLDER-VALUES-20261202 §1 2번(12-02 갱신, 주인님 직접 지시 "담당자 원민철"),
 * DESIGN-PRIVACY-LEGAL-CHECKLIST-20261202 §3 1번(연락처는 메일만, 전화번호는 적지 않음). 이전 임시값 "작심천일 운영자"는 폐기.
 */
export const POLICY_OFFICER = "원민철";

/**
 * Supabase 저장 지역(확정 값, "(임시)" 없음). Backend 12-02 읽기 전용 확인(BE-SIGNUP-CONSENT-GUARD-20261202 §4.4):
 * Supabase 대시보드 Project Settings > General > Project region이 서울(ap-northeast-2)이다. Master msg_57fd9c26f9e7.
 * 법인 이름은 쓰지 않는다: 제공사 개인정보 방침은 Supabase Pte. Ltd., 사이트 표기는 Supabase Inc.라 계약 상대가 미확인이다
 * (Backend BE-POLICY-OPS-FACTS-20261202 §4.5, Master msg_e06e59f4eb5d). 5조 첫 문단에 (확인 필요)로 둔다.
 */
export const POLICY_STORAGE = "Supabase, 회원 정보 저장 지역 서울";

/**
 * Vercel 서버 함수 지역(확정 값, "(임시)" 없음). 주인님 승인으로 iad1(미국 동부)에서 서울(icn1)로 옮겼다.
 * Master msg_dab87c7576b7(12-02): 운영 배포 READY, 운영 응답 X-Vercel-Id icn1::icn1 확인. 확인한 것은 서버 함수 지역뿐이다.
 * 로그·백업이 어느 나라에 보관되는지와 보관 기간은 확인 전이다. Vercel Inc.는 국외 사업자이므로 국외 이전 문장은 "옮겨질 수 있습니다"를 남기고,
 * 로그 보관 기간 칸의 (확인 필요)도 그대로 둔다. Master msg_1228e49162e0: 확인한 범위(주 데이터베이스 저장, 서버 함수 실행)만 쓰고,
 * 로그·백업 지역과 보관 기간 등 국외 이전 세부 항목은 5조 첫 문단에 (확인 필요)로 남긴다.
 */
export const POLICY_HOSTING = "Vercel Inc., 사이트 서버 실행 지역 서울";

/**
 * 국외 사업자 공식 개인정보 문의 창구(확정 값). Backend BE-POLICY-OPS-FACTS-20261202 §4.5(제공사 개인정보 방침 원문, Vercel은 DPA 7.3도),
 * Master msg_e06e59f4eb5d. Supabase DPA의 .io 주소는 원문 미확인이라 방침의 .com만 쓴다. 두 회사 주소, DPO, 한국 대리인은 문서에 없거나 미확인이라 쓰지 않는다.
 */
export const POLICY_SUPABASE_PRIVACY_EMAIL = "privacy@supabase.com";
export const POLICY_VERCEL_PRIVACY_EMAIL = "privacy@vercel.com";
export const POLICY_VERCEL_REQUEST_CENTER = "datarequest.vercel.com/privacy";

/**
 * 바뀔 수 있거나 아직 정하지 않은 값. 화면에서는 모두 "(임시)"를 붙인다(Master msg_5033d15ca676).
 * - 저장 지역은 대시보드 확인으로 확정돼 POLICY_STORAGE로 옮겼다(Master msg_57fd9c26f9e7).
 * - 호스팅은 icn1 운영 적용과 READY 확인으로 확정돼 POLICY_HOSTING으로 옮겼다(Master msg_dab87c7576b7).
 * - 승인 기준 문장(approvalRule)은 없앴다. 주인님 12-02 "그냥 자동 가입처리해": 인증 메일 확인 뒤 운영자 승인 없이 가입이 끝난다.
 */
export const POLICY_TEMP = {
  storage: "Supabase Inc., 저장 지역 서울(작업 기록 기준, 운영 설정 미확인)",
  effectiveDate: "202X년 xx월 xx일",
} as const;

/** 임시값 바로 뒤에 "(임시)"를 붙인다. 표시 앞 공백은 &nbsp;라 "(임시)"만 다음 줄로 떨어지지 않는다. */
export function Temp({ children }: { children: ReactNode }) {
  return (
    <>
      {children}&nbsp;<span className="ds-temp-tag">(임시)</span>
    </>
  );
}

/**
 * 사실 확인 전이라 단정하지 않는 자리 뒤에 "(확인 필요)"를 붙인다(Master msg_66b747ff9ba4). (임시) 표시와 같은 모양이다.
 * 수동 삭제 범위·지우는 방법·법령에 따른 보관 예외가 확인되면 문장으로 바꾸고 이 표시를 뗀다.
 */
export function Unconfirmed() {
  return (
    <>
      &nbsp;<span className="ds-temp-tag">(확인 필요)</span>
    </>
  );
}

/** 메일 주소는 "@" 뒤와 도메인 점 뒤에서만 줄이 바뀐다(꼬리말 문의 줄과 같은 규칙). */
export function EmailText({ email }: { email: string }) {
  const at = email.indexOf("@");
  const labels = email.slice(at + 1).split(".");
  return (
    <>
      {email.slice(0, at + 1)}
      <wbr />
      {labels.map((label, i) => (
        <Fragment key={i}>
          {label}
          {i < labels.length - 1 ? (
            <>
              .<wbr />
            </>
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

const NOWRAP = { whiteSpace: "nowrap" } as const;

/**
 * 가운뎃점마다 바로 앞 조각과 점을 줄 안 바뀜으로 묶는다: "가입·승인·변경" = [가입·][승인·]변경 (Design D1·D2, Tester D2·D3). 글자는 바꾸지 않는다.
 * - Chrome은 가운뎃점 앞에서도 줄을 바꾼다. 묶음 덕분에 점은 줄 맨 앞에 오지 않고, 점 뒤(묶음 사이)에서만 줄이 바뀔 수 있다.
 * - <wbr />는 쓰지 않는다. 줄머리를 못 막았고, 낭독 이름에 빈칸("변경· 중단")을 만들었다(Tester D3).
 * - 낱말 전체를 묶으면 180px·Noto에서 "가입·승인·변경"이 글 상자보다 0.8px 넓어졌다. 그래서 점 단위로 나눠 묶는다.
 * - 묶음 밖 글은 한 문자열로 모아 넘긴다. 글 조각이 이어지면 서버 렌더가 사이에 주석을 끼워 낭독 이름의 빈칸이 빠질 수 있다.
 */
export function Dots({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let plain = "";
  const pieces = text.split(/(?<=·)/); // 점은 앞 조각 끝에 남는다
  for (const piece of pieces) {
    if (!piece.endsWith("·")) {
      plain += piece;
      continue;
    }
    const cut = piece.lastIndexOf(" ") + 1; // 점 바로 앞 낱말 조각만 묶는다
    plain += piece.slice(0, cut);
    if (plain) out.push(plain);
    plain = "";
    out.push(
      <span key={out.length} style={NOWRAP}>
        {piece.slice(cut)}
      </span>,
    );
  }
  if (plain) out.push(plain);
  return <>{out}</>;
}

/** 누리집 주소는 점 뒤에서만 줄이 바뀐다(Design D3, 12-01 주소 규칙). 조각 안에서는 끊기지 않는다. */
export function DomainText({ domain }: { domain: string }) {
  const labels = domain.split(".");
  return (
    <>
      {labels.map((label, i) =>
        i < labels.length - 1 ? (
          <Fragment key={i}>
            <span style={NOWRAP}>{label}.</span>
            <wbr />
          </Fragment>
        ) : (
          <span key={i} style={NOWRAP}>
            {label}
          </span>
        ),
      )}
    </>
  );
}

/**
 * 화면 맨 위 초안 띠. 160px 막대 조건(글 칸 87px)에 들어가게 낱말은 네 글자 이하(Design msg_9f0a11be4a95, Master msg_f6f4aad11d31). 정식 공개 전 초안이고 (임시) 값은 공개 전 다시 확인하거나 갱신할 항목이라는 것을 먼저 보인다.
 * 공개 전 배포에서도 가입 동의 칸 링크로 열리므로(주인님 12-03) "공개 금지"·"배포하지 않습니다"는 쓰지 않는다(Master msg_5f1ea1d82bd9).
 * (임시)는 "가짜 값"이 아니다. 지금은 맞지만 바뀔 예정인 값에도 붙는다(Master msg_e96852cecd6f).
 * 전문가 검토는 하지 않기로 했다(주인님 12-02 "필요 없어").
 */
export function DraftBanner({ children }: { children?: ReactNode }) {
  return (
    <div className="ds-draft-banner" role="note">
      <strong className="ds-draft-banner-title">확정 전 초안</strong>
      <p>정식 공개 전 초안이라 내용이 바뀔 수 있습니다. (임시) 표시는 공개 전 다시 확인할 값입니다.</p>
      {children}
    </div>
  );
}
