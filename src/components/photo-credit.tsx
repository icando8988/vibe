/**
 * 사이트 사진 파일 공용 목록: 홈·로그인·관리자 사진 띠가 같은 파일을 쓴다.
 * 이미지 지침(DEC-IMAGE-NO-CAPTION-20261206, 주인님 12-06): 사진 위·옆에 안내·출처 글을 넣지 않고, 출처 표기가 필요한 라이선스(CC BY·BY-SA 등) 사진은 쓰지 않는다.
 * hero·band·prep은 CC0(출처 표기 불필요, 근거는 결과 폴더 보고서 DESIGN-PHOTO-SWAP-CC0).
 * admin*는 주인님 직접 촬영 사진(public/images/admin, 시안 DESIGN-ADMIN-BAND-PHOTO-REFRESH-20261210 가공본, 사진 속 기록 없음).
 */
/** 사진 파일(public/images/home). 관리자 사진 띠도 같은 파일을 쓴다. */
export const PHOTO_FILES = {
  hero: { webp: '/images/home/home-hero-gravel-trail.webp', jpg: '/images/home/home-hero-gravel-trail.jpg', width: 1080, height: 1080 },
  band: { webp: '/images/home/home-band-steppe.webp', jpg: '/images/home/home-band-steppe.jpg', width: 1920, height: 275 },
  prep: { webp: '/images/home/home-prep-tent.webp', jpg: '/images/home/home-prep-tent.jpg', width: 1200, height: 900 },
  adminRoadWide: { webp: '/images/admin/admin-band-road-wide.webp', jpg: '/images/admin/admin-band-road-wide.jpg', width: 1600, height: 1200 },
  adminRoadClose: { webp: '/images/admin/admin-band-road-close.webp', jpg: '/images/admin/admin-band-road-close.jpg', width: 1600, height: 1200 },
  adminSea: { webp: '/images/admin/admin-band-sea.webp', jpg: '/images/admin/admin-band-sea.jpg', width: 1600, height: 1200 },
  adminHand: { webp: '/images/admin/admin-band-hand.webp', jpg: '/images/admin/admin-band-hand.jpg', width: 1200, height: 1600 },
  adminTraining: { webp: '/images/admin/admin-band-training.webp', jpg: '/images/admin/admin-band-training.jpg', width: 1200, height: 1600 },
} as const;

export type PhotoKey = keyof typeof PHOTO_FILES;
