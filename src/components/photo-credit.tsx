/**
 * 분위기 연출용 사진 출처 공용 모듈(Claude-master msg_3b15d41b2e36): 홈·로그인·관리자 사진 띠가 같은 값을 쓴다.
 * 값과 표기는 project-home.tsx에서 글자 그대로 옮겼다(홈 화면 변화 없음).
 */
/**
 * DESIGN-HOME-PHOTO-REVISION-102: 홈 실사 사진(분위기 연출용). Wikimedia Commons 출처·라이선스를 화면에 함께 표기한다.
 * CC BY-SA 2.0 사진은 저작자·라이선스·변경(크기 조정·압축) 표기가 필요하다. 이 프로젝트의 실제 여정·인물 사진이 아니다.
 */
export const PHOTO_CREDITS = {
  hero: { author: 'Dennis Kleine', license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/', source: 'https://commons.wikimedia.org/wiki/File:Cycling_tourist_with_racks_and_panniers_riding_on_a_gravel_road.jpg' },
  band: { author: 'likeablerodent', license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/', source: 'https://commons.wikimedia.org/wiki/File:Kazakhstan_in_autumn_(9720298344)_(cropped).jpg' },
  prep: { author: 'JaredMcKenzie', license: 'CC0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', source: 'https://commons.wikimedia.org/wiki/File:Giant_Roam_2_hybrid_bicycle_beside_a_lightweight_tent_during_cycle_touring_in_the_Australian_bush.jpg' },
} as const;

export function PhotoCredit({ credit, changed = true }: { credit: (typeof PHOTO_CREDITS)[keyof typeof PHOTO_CREDITS]; changed?: boolean }) {
  return (
    <>
      사진 <a href={credit.source} target="_blank" rel="noopener noreferrer">{credit.author}<span className="ds-visually-hidden"> (Wikimedia Commons, 새 창에서 열림)</span></a>
      {' · '}<a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer">{credit.license}<span className="ds-visually-hidden"> 라이선스 (새 창에서 열림)</span></a>
      {changed ? ' · 크기 조정' : null}
    </>
  );
}

/** 사진 파일(public/images/home). 관리자 사진 띠도 같은 파일을 쓴다. */
export const PHOTO_FILES = {
  hero: { webp: '/images/home/home-hero-gravel-road.webp', jpg: '/images/home/home-hero-gravel-road.jpg', width: 1080, height: 1080 },
  band: { webp: '/images/home/home-band-kazakhstan.webp', jpg: '/images/home/home-band-kazakhstan.jpg', width: 1920, height: 275 },
  prep: { webp: '/images/home/home-prep-tent.webp', jpg: '/images/home/home-prep-tent.jpg', width: 1200, height: 900 },
} as const;

export type PhotoKey = keyof typeof PHOTO_CREDITS;
