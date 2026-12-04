import type { Metadata } from "next";
import {
  DomainText,
  Dots,
  DraftBanner,
  EmailText,
  POLICY_CONTACT_EMAIL,
  POLICY_HOSTING,
  POLICY_OFFICER,
  POLICY_STORAGE,
  POLICY_SUPABASE_PRIVACY_EMAIL,
  POLICY_TEMP,
  POLICY_VERCEL_PRIVACY_EMAIL,
  POLICY_VERCEL_REQUEST_CENTER,
  Temp,
  Unconfirmed,
} from "@/components/policy-draft";
import { PageMain } from "../_components/page-main";

/*
 * 개인정보 처리방침 내부 시안(Front task_1cc7e7832306). 본문은 Design 기본안 §2 문장 그대로, 빈칸은 임시값 문서 값에 (임시)를 붙였다.
 * 내부 작성 단계이고 공개 금지라 검색에 노출하지 않는다(robots noindex).
 * 자동 가입(주인님 12-02): 운영자 승인 관련 문장은 Design 법정 항목 점검표 §4-1 "바꿀 문장" 그대로 고쳤다.
 * 탈퇴(주인님 12-02, Master msg_66b747ff9ba4): 메일 문의를 받아 운영자가 직접 지운다. 30일 미인증 삭제와 2년 미로그인 삭제는
 * 구현되지 않아 약속 문장을 뺐다.
 * 운영 사실(Master msg_6986e3738c8c, Backend BE-POLICY-OPS-FACTS-20261202 ed8832b1c495013e):
 * - 3조: 일반 회원 탈퇴 때 지워지는 범위와, 관리자 계정이 운영 작업 기록 연결로 삭제가 제한되는 예외를 나눠 쓴다.
 *   DB 안 인증 감사 표가 남는지와 법령 보관 예외는 확인 전이라 (확인 필요). 프로젝트 전체 삭제(제공사 DPA)는 회원 탈퇴와 다른 일이라 쓰지 않는다.
 * - 5조: 로그 보관 기간은 로그 종류와 지금 요금제 기준으로 쓴다(Supabase 무료: API와 DB 1일, 인증 감사 로그 화면 24시간 / Vercel Hobby: 실행 기록 1시간).
 *   인증 감사 로그 화면(제공사)과 DB 안 인증 감사 표는 다른 것이다. 로그 저장 나라는 확인 전이라 (확인 필요).
 * - 6조: 자동 백업 없음(Supabase 무료). 제공사 저장 장치의 물리 파기 방식은 확인 전이라 (확인 필요).
 * - 권리: 처리 기한은 확정하지 않는다(Master). 10일 문장을 빼고 (확인 필요).
 * 국외 사업자 연락처(Master msg_e06e59f4eb5d, Backend BE-POLICY-OPS-FACTS-20261202 881e4faa48a497b7 §4.5~4.6):
 * - 5조 표에 두 회사의 공식 개인정보 문의 창구를 넣는다.
 * - 이 사이트의 주 DB와 서버 함수 지역(서울)과, 제공사의 일반 처리 조건(시스템 로그 국외 처리 가능, Vercel 주요 시설 미국)을 나눠 쓴다.
 * - Supabase 계약 법인, 로그 저장 나라, Vercel 백업 위치와 기간, Hobby 요금제에 Vercel DPA가 적용되는지는 (확인 필요)로 둔다.
 * 쉬운 말(Master msg_0847d014888f, Design DESIGN-POLICY-PLAIN-WORDS-PROPOSAL-20261203 B3·C3, Backend BE-POLICY-OPS-FACTS-20261202 §4.8):
 * - 화면 글에는 근거 메모(대시보드 확인), 지역 코드, 요금제 상품 이름, 개발 용어(주 DB, 서버 함수, API)를 쓰지 않는다. 근거는 이 주석과 policy-draft에만 둔다.
 * - 인증 감사 기록은 로그인 말고도 가입, 로그아웃, 비밀번호 변경, 계정 삭제 등을 남기므로 "계정 이용 기록(… 등)"으로 쓴다.
 *   제공사 화면 보관 24시간(5조, 확정)과 DB 안 기록의 저장 설정·탈퇴 뒤 처리(3조, 미확인)를 나눠 둔다.
 * 관리자 표시 이름(Master msg_5bdf873d68c1, Backend BE-POLICY-ART3-DISPLAY-NAME-FOLLOWUP §3): 운영 기준 커밋에 입력 화면이 없어
 *   1조 목적 문장과 2조 "관리자 계정만 선택" 항목을 뺐다. 과거 입력값이 남았는지는 단정하지 않는다. 화면을 되살리면 문구를 별도 변경으로 다시 연결한다.
 * 3조 삭제 제한 문장 재검토 조건(Master msg_5bdf873d68c1): 참여·주문 기능을 공개하기 전에, 그 기능이 회원 행을 참조해 삭제를 막는지 확인하고 문장을 다시 본다.
 * 받는 정보(주인님 12-02, Master msg_e74d4b9a8347): 이메일만 받는다. 비밀번호는 로그인 수단이라 남긴다. 표시 이름(닉네임)은 받지 않아 항목과 권리 문장에서 뺐다.
 * 운영 지역(Master msg_57fd9c26f9e7): Supabase 서울은 대시보드 확인 값이라 (임시)를 뗐다. Vercel 서버 함수 서울(icn1)은 운영 READY 확인(Master msg_dab87c7576b7)으로 (임시)를 뗐다. 로그·백업 지역은 단정하지 않는다.
 */
export const metadata: Metadata = { title: "개인정보 처리방침", robots: { index: false, follow: false } };

const SECTIONS = [
  ["purpose", "처리 목적"],
  ["items", "처리 항목"],
  ["retention", "보유 기간"],
  ["third-party", "제3자 제공"],
  ["outsourcing", "처리 위탁과 국외 이전"],
  ["destruction", "파기 절차와 방법"],
  ["rights", "이용자의 권리와 행사 방법"],
  ["under-14", "만 14세 미만"],
  ["cookies", "쿠키"],
  ["safety", "안전성 확보 조치"],
  ["officer", "개인정보 보호책임자와 문의처"],
  ["remedy", "권익 침해 구제"],
  ["changes", "변경"],
] as const;

type SectionId = (typeof SECTIONS)[number][0];
const heading = (id: SectionId) => {
  const i = SECTIONS.findIndex(([s]) => s === id);
  return (
    <h2 id={id}>
      {i + 1}. {SECTIONS[i]?.[1]}
    </h2>
  );
};

export default function PrivacyPage() {
  return (
    <PageMain eyebrow="정책" title="개인정보 처리방침" keepAll>
      <DraftBanner />
      <p className="ds-policy-meta">
        시행일{" "}
        <Temp>
          <span className="ds-date-tbd">{POLICY_TEMP.effectiveDate}</span>
        </Temp>
      </p>
      <p>작심천일(이하 &quot;사이트&quot;)은 개인정보 보호법에 따라 이용자의 개인정보를 보호하고 관련 고충을 빨리 처리하기 위해 다음과 같이 처리방침을 둡니다.</p>

      <nav className="ds-policy-toc" aria-labelledby="privacy-toc">
        <h2 id="privacy-toc">차례</h2>
        <ol>
          {SECTIONS.map(([id, title]) => (
            <li key={id}>
              <a href={`#${id}`}>{title}</a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="ds-policy">
        {heading("purpose")}
        <p>회원 가입과 본인 확인(인증 메일), 로그인 유지, 회원 참여 기능 제공, 문의 응대와 공지 전달에 씁니다. 이 밖의 목적으로 쓰지 않습니다.</p>

        {heading("items")}
        <ul>
          <li>필수: 이메일, 비밀번호(암호화 저장)</li>
          <li>
            <Dots text="자동으로 생기는 정보: 가입·변경 시각, 로그인 유지 쿠키, 접속 기록(IP 주소·접속 시각 등 서비스 운영 로그)" />
          </li>
        </ul>

        {heading("retention")}
        <p>
          회원 탈퇴 때까지. 탈퇴는 아래 연락처로 메일을 보내 요청하면 운영자가 직접 지웁니다. 일반 회원은 계정, 회원 정보, 역할, 접속 IP가 담긴 접속 세션이 함께 지워집니다. 이미 발급된 로그인 정보는 만료될 때까지 쓸 수 있습니다. 관리자 계정은 운영 작업 기록과 연결돼 있으면 그 기록을 정리하기 전까지 삭제가 제한될 수 있습니다. 데이터베이스 안에 남을 수 있는 계정 이용 기록이 탈퇴 뒤에도 남는지와 법령에 따라 따로 보관할 정보는 아직 확인하지 않았습니다.
          <Unconfirmed />
        </p>

        {heading("third-party")}
        <p>이용자의 개인정보를 다른 곳에 제공하지 않습니다. 법령에 근거가 있는 경우만 예외입니다.</p>

        {heading("outsourcing")}
        <p>
          사이트 운영을 위해 아래 서비스에 처리를 맡깁니다. 두 서비스 모두 국외 사업자입니다. 이 사이트의 회원 정보는 서울 지역에 저장하고, 사이트 서버도 서울 지역에서 실행합니다. 이와 별도로 제공사의 처리 조건에 따라 시스템 로그 등은 다른 나라에서 처리될 수 있고, Vercel의 주요 처리 시설은 미국에 있습니다. 그래서 이용 과정에서 개인정보가 국외로 옮겨질 수 있습니다. Supabase의 계약 법인, 로그가 저장되는 나라, Vercel 백업의 보관 위치와 기간, Vercel 처리 조건이 지금 요금제에 적용되는지는 아직 확인하지 않았습니다.
          <Unconfirmed />
        </p>
        <ul className="ds-policy-items">
          <li>
            <dl>
              <dt>받는 자와 나라</dt>
              <dd>
                {POLICY_STORAGE}
              </dd>
              <dt>맡기는 일</dt>
              <dd>회원 인증, 회원 정보 저장</dd>
              <dt>옮겨지는 항목</dt>
              <dd>처리 항목 전부</dd>
              <dt>옮기는 때와 방법</dt>
              <dd>
                <Dots text="가입·이용할 때 네트워크로" />
              </dd>
              <dt>보유 기간</dt>
              <dd>회원 탈퇴 또는 위탁 계약 종료 때까지</dd>
              <dt>접속 기록 보관</dt>
              <dd>서비스 접속과 데이터베이스 처리 기록 1일, 계정 이용 기록(가입, 로그인, 로그아웃, 비밀번호 변경, 계정 삭제 등) 24시간. 지금 쓰는 무료 요금제 기준</dd>
              <dt>개인정보 문의</dt>
              <dd>
                <EmailText email={POLICY_SUPABASE_PRIVACY_EMAIL} />
              </dd>
            </dl>
          </li>
          <li>
            <dl>
              <dt>받는 자와 나라</dt>
              <dd>
                {POLICY_HOSTING}
              </dd>
              <dt>맡기는 일</dt>
              <dd>사이트 운영, 접속 기록</dd>
              <dt>옮겨지는 항목</dt>
              <dd>접속 기록, 쿠키</dd>
              <dt>옮기는 때와 방법</dt>
              <dd>사이트에 접속할 때 네트워크로</dd>
              <dt>보유 기간</dt>
              <dd>사이트 실행 기록 1시간. 지금 쓰는 무료 요금제 기준</dd>
              <dt>개인정보 문의</dt>
              <dd>
                <EmailText email={POLICY_VERCEL_PRIVACY_EMAIL} />, 요청 센터 <DomainText domain={POLICY_VERCEL_REQUEST_CENTER} />
              </dd>
            </dl>
          </li>
        </ul>
        <p>국외 이전을 원하지 않으면 가입하지 않거나 탈퇴할 수 있습니다. 이 경우 회원 기능은 쓸 수 없지만 공개 글은 계속 볼 수 있습니다.</p>

        {heading("destruction")}
        <p>
          보유 기간이 끝나거나 목적을 이루면 지체 없이 지웁니다. 전자 파일은 데이터베이스에서 삭제하고, 종이 문서는 만들지 않습니다. 지금은 데이터베이스 자동 백업을 쓰지 않습니다. 백업을 도입하면 보관 기간과 지역을 이 방침에 적습니다. 서비스 제공사 저장 장치의 물리적 파기 방식은 아직 확인하지 않았습니다.
          <Unconfirmed />
        </p>

        {heading("rights")}
        <p>이용자는 언제든 자기 개인정보의 열람, 정정, 삭제, 처리 정지, 동의 <span style={{ whiteSpace: "nowrap" }}>철회(탈퇴)를</span> 요구할 수 있습니다. 아래 연락처로 메일을 보내면 처리합니다. 처리 기한은 아직 확정하지 않았습니다.<Unconfirmed /></p>

        {heading("under-14")}
        <p>만 14세 미만은 가입할 수 없습니다.</p>

        {heading("cookies")}
        <p>로그인 상태를 유지하는 데 꼭 필요한 쿠키만 씁니다. 방문 분석이나 광고 쿠키는 쓰지 않습니다. 브라우저 설정에서 쿠키를 막을 수 있지만, 그러면 로그인이 유지되지 않습니다.</p>

        {heading("safety")}
        <p>비밀번호 암호화 저장, 전송 구간 암호화(HTTPS), 관리 권한을 운영자에게만 부여, 회원 정보 접근 권한 제한(본인과 운영자만).</p>

        {heading("officer")}
        <ul>
          <li>
            보호책임자: {POLICY_OFFICER}
          </li>
          <li>
            연락처: <EmailText email={POLICY_CONTACT_EMAIL} />
          </li>
        </ul>

        {heading("remedy")}
        <p>
          개인정보 침해 신고센터(국번 없이 118, <DomainText domain="privacy.kisa.or.kr" />), 개인정보 분쟁조정위원회(1833-6972, <DomainText domain="kopico.go.kr" />), 대검찰청(국번 없이 1301), 경찰청(국번 없이 182)에 상담하거나 신고할 수 있습니다.
        </p>

        {heading("changes")}
        <p>
          이 방침을 바꾸면 시행 7일 전에 사이트에 알립니다. 시행일:{" "}
          <Temp>
            <span className="ds-date-tbd">{POLICY_TEMP.effectiveDate}</span>
          </Temp>
        </p>
      </div>
    </PageMain>
  );
}
