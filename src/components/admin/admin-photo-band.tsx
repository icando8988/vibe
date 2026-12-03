import { PHOTO_CREDITS, PHOTO_FILES, type PhotoKey } from "@/components/photo-credit";

/**
 * 관리자 A안 '여정 사진 띠'(주인님 결정 A안, Design DESIGN-ADMIN-THEME-A-ON-3BF8165C 3절 사양, Claude-master msg_51d4cf872872).
 * - 상단 메뉴 각 칸의 첫 화면에만, <main> 맨 앞에 둔다. 띠의 h1이 그 화면의 유일한 h1이다.
 * - 사진은 꾸밈이라 alt="". 공개 홈과 같은 파일(webp 먼저, jpg 대체)과 같은 출처 값(PHOTO_CREDITS)을 쓴다.
 * - 출처 글: 사양 문장 + 홈과 같은 변경 표기 "크기 조정"(CC BY-SA 조건). 가운뎃점 앞뒤 빈칸은 JSX 글 안에 두어 낭독에서 빠지지 않게 한다.
 * - 띠 안에 단추·양식·<wbr> 없음. 모양은 design.css .ds-admin-band 규칙(Design 몫).
 */
export type AdminBandSpec = {
  /** 상단 메뉴 칸 이름(머리말) */
  kicker: string;
  photo: PhotoKey;
  /** 사진 자르는 위치(object-position). 없으면 CSS 기본값 */
  position?: string;
  lead?: string;
};

export function AdminPhotoBand({ kicker, photo, position, lead, title, headingId = "page-title" }: AdminBandSpec & { title: string; headingId?: string }) {
  const file = PHOTO_FILES[photo];
  const credit = PHOTO_CREDITS[photo];
  return (
    <section className="ds-admin-band" aria-labelledby={headingId}>
      <picture>
        <source srcSet={file.webp} type="image/webp" />
        <img className="ds-admin-band-media" src={file.jpg} alt="" width={file.width} height={file.height} decoding="async" style={position ? { objectPosition: position } : undefined} />
      </picture>
      <div className="ds-container ds-admin-band-inner">
        <p className="ds-admin-band-kicker">{kicker}</p>
        <h1 id={headingId}>{title}</h1>
        {lead ? <p className="ds-admin-band-lead">{lead}</p> : null}
        <p className="ds-admin-band-credit">
          분위기 연출용 사진이며 이 프로젝트의 실제 여정이나 인물이 <span className="ds-nowrap">아닙니다 ·</span> 사진 <a href={credit.source} target="_blank" rel="noopener noreferrer">{credit.author}<span className="ds-visually-hidden"> (Wikimedia Commons, 새 창에서 열림)</span></a> · <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer">{credit.license}<span className="ds-visually-hidden"> 라이선스 (새 창에서 열림)</span></a> · 크기 조정
        </p>
      </div>
    </section>
  );
}
