import Link from 'next/link';
/**
 * 사이트 공통 꼬리말. 주인님 12-10 밤 최종(DESIGN-SITE-FOOTER-ONELINE-20261210 R2, Codex-master msg_8dd28704b51e):
 * "이용약관 | 개인정보 처리방침" 두 링크만 한 줄로 남기고 사이트 이름, 소개 문장, 검토용 표시, 문의 제목과 안내, 환불 안내, 참여 안내 링크는 뺀다.
 * 홈·책 화면의 #contact 링크가 오도록 연락처 앵커(id·포커스 받기)는 링크 줄 묶음에 그대로 둔다.
 * 처리방침은 이름 그대로 굵게(strong). 가르는 막대는 화면에만 보이고 읽기 프로그램에는 넘기지 않는다.
 */
export function SiteFooter() {
  return (
    <footer className="ds-footer">
      <div id="contact" className="ds-container ds-contact ds-footer-bar" tabIndex={-1}>
        <p className="ds-policy-links">
          <Link href="/terms">이용약관</Link>
          <span className="ds-footer-sep" aria-hidden="true">|</span>
          <Link href="/privacy"><strong>개인정보 처리방침</strong></Link>
        </p>
      </div>
    </footer>
  );
}
