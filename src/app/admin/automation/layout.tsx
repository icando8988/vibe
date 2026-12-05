import type { ReactNode } from "react";
import { KitPhotoBand } from "@/components/admin/kit-photo-band";
import "./kit-tailwind.css";
import "./kit-shell.css";

/** 자동화 키트 화면(쓰레드·인스타·블로그) 공용 틀: 키트 Tailwind 유틸리티와 키트 화면 틀 규칙(사이트 꼬리말 숨김)만 이 아래에서 불러온다. 관리자 판정은 각 화면이 한다. */
export default function AutomationLayout({ children }: { children: ReactNode }) {
  // C안 2차(주인님 12-06): 키트 위 얇은 사진 띠. 키트 본문은 그대로.
  return (
    <>
      <KitPhotoBand />
      {children}
    </>
  );
}
