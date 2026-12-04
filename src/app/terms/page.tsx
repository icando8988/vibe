import type { Metadata } from "next";
import { Dots, DraftBanner, EmailText, POLICY_CONTACT_EMAIL, POLICY_TEMP, Temp, Unconfirmed } from "@/components/policy-draft";
import { PageMain } from "../_components/page-main";

/*
 * 이용약관 내부 시안(Front task_1cc7e7832306). Design 기본안 §1 "이용약관 기본안(뼈대)" 8개 항목만 옮겼다.
 * 조항 문장은 기본안에 없어서 새로 쓰지 않았다(법률 문구 창작 금지). 각 조는 "담을 내용"만 보인다.
 * 탈퇴 문의 주소는 확정 공식 메일이다. 승인 기준 줄은 자동 가입 결정(주인님 12-02)으로 지웠다. 공개 금지라 robots noindex.
 * 조항 문장은 Master 판단 전이라 새로 쓰지 않는다. 전문가 검토는 하지 않기로 해서 안내를 "내부 작성 단계"로 바꿨다.
 * 12-03: 공개 전 배포에서 가입 동의 칸 링크로 여는 초안(주인님 결정). Master 초안의 조항 문장을 그대로 넣고, 검색 비노출은 유지한다(Master msg_5f1ea1d82bd9).
 */
export const metadata: Metadata = { title: "이용약관", robots: { index: false, follow: false } };

/*
 * Master 이용약관 내부 초안 v1.0.0(TERMS-INTERNAL-DRAFT-20261203-CC-MASTER-01, sha256 684b4b71…) 제1조~제11조 문장 그대로(Master msg_5f1ea1d82bd9, 제1조 괄호 정의 제거 msg_34a61ed2cb86).
 * [id, 제목, 문단들, 번호 목록, 메모들]. 문단의 {EMAIL}은 공식 문의 메일(EmailText, 주소 줄바꿈 자리)로 바꾼다.
 * 메모는 흐린 글로, 미확정 메모는 (확인 필요)를 붙인다. 글은 Dots로 점 앞 조각을 묶는다(가운뎃점 줄머리 방지).
 */
type Article = readonly [id: string, title: string, paras: readonly string[], items: readonly string[] | null, notes: readonly (readonly [text: string, unconfirmed: boolean])[]];
const ARTICLES: readonly Article[] = [
  ["purpose", "목적", ["이 약관은 작심천일 사이트가 제공하는 프로젝트 정보, 이메일 계정 및 참여 기능의 이용 조건과 사이트와 이용자의 기본적인 권리·의무를 정합니다."], null, []],
  ["effect", "시행과 변경", ["이 약관은 개인정보 처리방침 및 가입 동의 안내와 함께 게시하는 날부터 적용합니다. 사이트는 약관을 바꾸는 경우 변경 내용과 적용일을 사이트에서 확인할 수 있도록 알립니다. 이용자에게 불리하거나 동의 범위가 달라지는 변경은 변경 내용과 적용 시점을 가입 화면에서 안내하고 필요한 동의를 다시 받습니다."], null, [["시행일은 실제 공개일로 표시합니다.",false],["미확정 운영 결정: 변경 공지 기간과 기존 계정에 다시 동의를 받을 구체 기준.",true]]],
  ["service", "제공 서비스", ["사이트는 작심천일 프로젝트의 소개와 관련 콘텐츠를 제공하고, 이메일 계정으로 로그인하거나 가입할 수 있는 기능을 제공합니다. 새 일반 회원은 이메일 확인을 마치면 활성화됩니다. 관리자 기능은 일반 회원 자격과 별개이며 승인된 관리자에게만 제공됩니다. 일부 기능은 서비스 상태나 해당 화면의 안내에 따라 이용이 제한될 수 있습니다.","현재 사이트는 자체 결제나 거래를 제공하지 않습니다. 외부 후원·결제 서비스로 이동하는 경우 결제와 거래 내역은 해당 외부 서비스에서 처리하며, 사이트는 그 결제의 성공을 기록하거나 보증하지 않습니다."], null, []],
  ["account", "가입과 계정 관리", ["이용자는 본인의 이메일 주소와 정확한 정보를 사용해 가입해야 합니다. 새 일반 회원 계정은 이메일 확인을 마치면 활성화됩니다. 관리자 기능은 별도 승인된 관리자 권한이 있어야 이용할 수 있습니다. 이용자는 비밀번호와 계정 접근 수단을 안전하게 관리하고, 계정의 무단 사용을 알게 된 경우 사이트의 안내된 문의처로 알려야 합니다.","가입에 필요한 동의 사항은 가입 화면에서 확인할 수 있습니다. 필수 동의가 완료되지 않으면 가입 요청이 진행되지 않습니다. 계정의 가입·인증·승인 상태에 관한 구체적인 개인정보 처리는 개인정보 처리방침에 따릅니다."], null, []],
  ["conduct", "이용자의 준수사항", ["이용자는 다음 행위를 해서는 안 됩니다."], ["타인의 계정이나 정보를 허락 없이 사용하거나 타인을 사칭하는 행위","사이트 또는 다른 이용자의 정상적인 이용을 방해하거나 보안 통제를 우회하는 행위","법령 또는 제3자의 권리를 침해하는 자료를 입력·전송하거나 사이트를 통해 유통하는 행위","사이트의 취약점을 악용하거나 허용되지 않은 시스템·계정·데이터에 접근하는 행위","그 밖에 관계 법령과 이 약관에 어긋나는 행위"], []],
  ["ip", "콘텐츠와 지식재산권", ["사이트가 작성·제공하는 문서, 이미지, 디자인, 소프트웨어와 표지는 별도 표시가 없는 한 해당 권리자에게 권리가 있습니다. 이용자는 법령이 허용하는 범위를 넘어 권리자의 허락 없이 이를 복제·배포·수정·상업적으로 이용할 수 없습니다.","현재 이용자가 게시물이나 파일을 등록하는 기능은 확인되지 않았습니다. 향후 그런 기능을 제공하면 등록 자료의 공개 범위, 이용 허락, 삭제와 신고 절차를 별도 안내한 뒤 운영합니다."], null, []],
  ["external", "외부 서비스", ["사이트는 이메일 인증, 외부 후원 또는 외부 링크를 위해 제3자 서비스를 이용하거나 연결할 수 있습니다. 외부 서비스의 이용에는 해당 제공자의 약관과 개인정보 처리방침이 적용될 수 있습니다. 사이트는 외부 서비스가 처리하는 결제·계정·자료의 내용을 사이트가 직접 처리하거나 보증하는 것처럼 표시하지 않습니다."], null, []],
  ["changes", "서비스의 변경·중단", ["사이트는 보안, 점검, 기능 개선, 외부 서비스 장애 또는 운영상 필요에 따라 서비스의 전부나 일부를 변경하거나 일시 중단할 수 있습니다. 가능한 경우 사이트에 변경 또는 중단 사실을 안내합니다. 계정이나 개인정보의 보유·삭제는 개인정보 처리방침과 관계 법령에 따라 처리합니다."], null, []],
  ["restriction", "이용 제한과 계정 종료", ["사이트는 이용자가 이 약관이나 관계 법령을 위반하거나 보안·서비스 운영에 위험을 일으키는 경우 필요한 범위에서 기능을 제한하거나 계정을 정지·종료할 수 있습니다. 가능한 경우 제한 사유와 문의 방법을 안내합니다. 이용자가 계정 탈퇴를 요청하려면 {EMAIL}으로 문의할 수 있으며, 현재 운영자가 직접 처리합니다. 계정 종료 뒤 개인정보의 처리와 법령상 보관 예외는 개인정보 처리방침에 따릅니다."], null, [["미확정 운영 결정: 구체적인 제재 단계, 통지 시점, 이의제기 담당 및 문의 경로.",true]]],
  ["liability", "책임", ["사이트는 프로젝트 소개와 참여를 위한 정보를 제공합니다. 별도 표시가 없는 한 사이트의 콘텐츠는 개인별 건강·법률·재정 판단을 대신하지 않습니다. 관계 법령에서 허용하지 않는 책임 제한은 적용하지 않습니다."], null, []],
  ["contact", "문의와 준거 정보", ["약관 또는 계정 이용에 관한 문의는 {EMAIL}으로 할 수 있습니다."], null, [["미확정 운영 사실: 운영 주체의 정식 명칭, 연락처, 주소, 관할·분쟁 해결 안내.",true]]],
];

const articleHeading = (i: number, title: string) => `제${i + 1}조 ${title}`;

/** 문단 글. {EMAIL} 자리에 공식 문의 메일을 넣는다. */
function Para({ text }: { text: string }) {
  const [head, tail] = text.split("{EMAIL}");
  return (
    <p>
      <Dots text={head ?? ""} />
      {tail === undefined ? null : (
        <>
          <EmailText email={POLICY_CONTACT_EMAIL} />
          <Dots text={tail} />
        </>
      )}
    </p>
  );
}

export default function TermsPage() {
  return (
    <PageMain eyebrow="정책" title="이용약관" keepAll>
      <DraftBanner />
      <p className="ds-policy-meta">
        시행일{" "}
        <Temp>
          <span className="ds-date-tbd">{POLICY_TEMP.effectiveDate}</span>
        </Temp>
      </p>

      <nav className="ds-policy-toc" aria-labelledby="terms-toc">
        <h2 id="terms-toc">차례</h2>
        <ol>
          {ARTICLES.map(([id, title], i) => (
            <li key={id}>
              <a href={`#${id}`}>
                {/* 목차 링크는 inline-flex라 조각마다 따로 줄어든다. 글을 한 덩어리로 감싼다(측정: "서|비|스") */}
                <span>
                  <Dots text={articleHeading(i, title)} />
                </span>
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="ds-policy">
        {ARTICLES.map(([id, title, paras, items, notes], i) => (
          <section key={id} aria-labelledby={id}>
            <h2 id={id}>
              <Dots text={articleHeading(i, title)} />
            </h2>
            {paras.map((p) => (
              <Para key={p} text={p} />
            ))}
            {items ? (
              <ol>
                {items.map((t) => (
                  <li key={t}>
                    <Dots text={t} />
                  </li>
                ))}
              </ol>
            ) : null}
            {notes.map(([note, unconfirmed]) => (
              <p key={note} className="ds-muted">
                <Dots text={note} />
                {unconfirmed ? <Unconfirmed /> : null}
              </p>
            ))}
          </section>
        ))}
      </div>
    </PageMain>
  );
}
