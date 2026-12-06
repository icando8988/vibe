/**
 * 사이트 사진 파일 공용 목록: 홈·로그인·관리자 사진 띠가 같은 파일을 쓴다.
 * 이미지 지침(DEC-IMAGE-NO-CAPTION-20261206, 주인님 12-06): 사진 위·옆에 안내·출처 글을 넣지 않고, 출처 표기가 필요한 라이선스(CC BY·BY-SA 등) 사진은 쓰지 않는다.
 * 지금 사진은 모두 CC0(출처 표기 불필요). 원본 주소·라이선스 근거는 결과 폴더 보고서 DESIGN-PHOTO-SWAP-CC0에 둔다.
 */
/** 사진 파일(public/images/home). 관리자 사진 띠도 같은 파일을 쓴다. */
export const PHOTO_FILES = {
  hero: { webp: '/images/home/home-hero-gravel-trail.webp', jpg: '/images/home/home-hero-gravel-trail.jpg', width: 1080, height: 1080 },
  band: { webp: '/images/home/home-band-steppe.webp', jpg: '/images/home/home-band-steppe.jpg', width: 1920, height: 275 },
  prep: { webp: '/images/home/home-prep-tent.webp', jpg: '/images/home/home-prep-tent.jpg', width: 1200, height: 900 },
} as const;

export type PhotoKey = keyof typeof PHOTO_FILES;
