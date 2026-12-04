// 인스타 키트 v1.11 이식(사이트 관리자 영역 /admin/automation/instagram).
// 원본은 AIMaster(공용 DB·buylife.xyz)와 독립 설치판(NEXT_PUBLIC_STANDALONE_MODE)을 갈랐다.
// 사이트에서는 카드뉴스·공용 연결 계정까지 모두 쓰므로 AIMaster 쪽 갈래(IS_STANDALONE=false)로 고정하고,
// AIMaster 전용 값(buylife.xyz 주소·옛 주소 넘기기·휴대폰 판정·브랜드 이름)은 각 파일에서 사이트 값으로 바꿨다.
export const IS_STANDALONE = false;

/** 키트 화면·API가 붙은 사이트 안 경로 */
export const KIT_BASE = "/admin/automation/instagram";
export const KIT_API_BASE = "/api/automation/instagram";

/** 사이트 주소(끝 / 없이) — 사이트 OAuth와 같은 NEXT_PUBLIC_SITE_URL */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/$/, "");

/** 화면에 보이는 운영자(브랜드) 이름 — 사이트 관리자 화면이라 표시하지 않는다. */
export const BRAND_NAME = "";

/** 브라우저 탭 제목: 브랜드가 비어 프로그램 이름만 */
export function brandTitle(title: string): string {
  return BRAND_NAME ? `${title} | ${BRAND_NAME}` : title;
}
