import type { ReactNode } from "react";
import "./kit-tailwind.css";
import "./kit-shell.css";

/** 자동화 키트 화면(쓰레드·인스타·블로그) 공용 틀: 키트 Tailwind 유틸리티와 키트 화면 틀 규칙(사이트 꼬리말 숨김)만 이 아래에서 불러온다. 관리자 판정은 각 화면이 한다. */
export default function AutomationLayout({ children }: { children: ReactNode }) {
  // 주인님 12-06 직접 지시("상단 이미지 삭제하고 바로 프로그램 아랫쪽에 붙여"): 키트 위 사진 띠(C안 2차)를 빼고 키트를 관리 머리줄 바로 아래에 붙인다.
  // 다른 관리자 화면의 띠(admin-photo-band)는 그대로다.
  return <>{children}</>;
}
