import type { ReactNode } from "react";
import { AdminPhotoBand, type AdminBandSpec } from "@/components/admin/admin-photo-band";

/**
 * ProjectHome/BooksView 외 라우트의 유일한 본문 랜드마크.
 * SiteHeader의 '본문 바로가기'(#main-content)가 이 요소로 이동한다.
 * keepAll: 실측한 공개 화면만 켠다(단어 단위 줄바꿈). 관리자·로그인·내 정보는 기본값(꺼짐)을 유지한다.
 * adminWords: 관리자 화면 낱말 단위 줄바꿈(keep-all + overflow-wrap break-word). 공개 화면용 keepAll과 달리 글자 200% 제목·단추 크기는 바꾸지 않는다(FRONT-ADMIN-KEEPALL).
 * band: 관리자 상단 메뉴 첫 화면의 사진 띠(A안). 띠의 h1이 이 화면의 h1이라 본문 h1·eyebrow는 그리지 않는다.
 */
export function PageMain({ eyebrow, title, keepAll = false, adminWords = false, band, children }: {
  eyebrow?: string; title: string; keepAll?: boolean; adminWords?: boolean; band?: AdminBandSpec; children: ReactNode;
}) {
  return (
    <main id="main-content" tabIndex={-1} className={keepAll ? "ds-main ds-main--keep-all" : adminWords ? "ds-main ds-main--admin-words" : "ds-main"}>
      {band ? <AdminPhotoBand {...band} title={title} /> : null}
      <div className="ds-container ds-section app-prose">
        {!band && eyebrow ? <p className="ds-eyebrow">{eyebrow}</p> : null}
        {band ? null : <h1>{title}</h1>}
        {children}
      </div>
    </main>
  );
}
