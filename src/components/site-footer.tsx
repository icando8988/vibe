import Link from 'next/link';
export function SiteFooter() {
  return (
    <footer className="ds-footer">
      <div className="ds-container ds-footer-grid">
        <div>
          <p className="ds-footer-title">작심천일</p>
          <p>도전의 이야기와 책으로 만나는 여정.</p>
          <p className="ds-muted">비공개 검토용 화면 · 공식 이름과 공개 자료 준비 중</p>
        </div>
        <div id="contact" className="ds-contact" tabIndex={-1}>
          <h2>문의와 정책</h2>
          <p>공식 문의 연락처는 준비 중입니다. 현재 이 화면에서는 문의를 접수하지 않습니다.</p>
          {/* 꼬리말 나안(주인님 12-04, DESIGN-FOOTER-SIGNUP-OPEN-COPY-20261203 1절 '나 단계'): 가입 동의 칸이 가리키는 두 문서를 링크로 올리고, 처리방침은 이름 그대로 굵게. 거래·결제 없음 안내는 남긴다. 연락처 줄은 결정 전이라 위 운영 문장 그대로. 가운뎃점 앞은 &nbsp;(줄 첫머리 점 방지). */}
          <p className="ds-policy-links">
            <Link href="/terms">이용약관</Link>&nbsp;· <Link href="/privacy"><strong>개인정보 처리방침</strong></Link>
          </p>
          <p>취소 및 환불 정책은 거래를 시작할 때 안내합니다. 지금은 거래와 결제를 제공하지 않습니다.</p>
          <Link href="/how-it-works">참여 전 확인할 내용 보기 <span aria-hidden="true">↗</span></Link>
        </div>
      </div>
    </footer>
  );
}
