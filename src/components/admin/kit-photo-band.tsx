"use client";

import { usePathname } from "next/navigation";
import { PHOTO_CREDITS, PHOTO_FILES } from "@/components/photo-credit";

/**
 * 관리자 리뉴얼 C안 2차(주인님 12-06 "C안으로 진행해"): 자동화 키트 화면 위 얇은 사진 띠.
 * - 키트 본문(각 키트 layout·화면 파일)은 건드리지 않고 공용 automation/layout.tsx에서 키트 위에 얹는다(12-04 '키트 그대로').
 * - 키트 화면마다 자기 제목(h1)이 있으므로 띠에는 h1·구역 표시를 두지 않는다(제목 하나 유지). 띠 글은 꾸밈 겸 위치 안내다.
 * - 768px 미만에서는 숨긴다(design.css .ds-admin-band--kit): 인스타 키트 휴대폰 메뉴 줄이 화면 위에 고정돼 띠를 가린다.
 * - 사진·출처 값은 공개 홈·다른 띠와 같은 PHOTO_FILES·PHOTO_CREDITS(카자흐스탄, C안 시안).
 */
const KIT_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["/admin/automation/threads", "쓰레드 자동화"],
  ["/admin/automation/instagram", "인스타 자동화"],
  ["/admin/automation/blog", "블로그 자동화"],
];

export function KitPhotoBand() {
  const pathname = usePathname() ?? "";
  const label = KIT_LABELS.find(([href]) => pathname === href || pathname.startsWith(`${href}/`))?.[1];
  if (!label) return null;
  const file = PHOTO_FILES.band;
  const credit = PHOTO_CREDITS.band;
  return (
    <div className="ds-admin-band ds-admin-band--kit">
      <picture>
        <source srcSet={file.webp} type="image/webp" />
        <img className="ds-admin-band-media" src={file.jpg} alt="" width={file.width} height={file.height} decoding="async" />
      </picture>
      <div className="ds-container ds-admin-band-inner">
        <p className="ds-admin-band-kicker">관리 · 자동화 키트</p>
        <p className="ds-admin-band-title">{label}</p>
        <p className="ds-admin-band-credit">
          분위기 연출용 사진이며 이 프로젝트의 실제 여정이나 인물이 <span className="ds-nowrap">아닙니다 ·</span> 사진 <a href={credit.source} target="_blank" rel="noopener noreferrer">{credit.author}<span className="ds-visually-hidden"> (Wikimedia Commons, 새 창에서 열림)</span></a> · <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer">{credit.license}<span className="ds-visually-hidden"> 라이선스 (새 창에서 열림)</span></a> · 크기 조정
        </p>
      </div>
    </div>
  );
}
