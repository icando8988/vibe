import type { Metadata } from "next";
import type { ReactNode } from "react";
import { KitStartSlot } from "@/app/admin/publish/_source/kit-start-slot";
import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { Sidebar } from "@/components/kit-instagram/layout/Sidebar";
import "./kit-instagram.css";

// 인스타 자동화 키트 v1.11 화면 틀 — 키트 (dashboard)/layout.tsx 그대로(옆 메뉴 + 본문).
// 이식: 최상위 .kit-instagram 감싸개 안에 키트 꾸밈(kit-instagram.css, globals.css 접두판)을 가둔다(Claude-IT12master msg_c2dc1e4de169).
// 로그인·이용 권한은 사이트 관리자 확인(requireProgramAccess → requireDistributionActor). AIMaster 공지 띠(notices 표)는 뺐다.
export const metadata: Metadata = {
  title: "인스타 자동화",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function InstagramAutomationLayout({ children }: { children: ReactNode }) {
  const user = await requireProgramAccess();

  return (
    <div className="kit-instagram">
      <div className="flex min-h-screen flex-col md:flex-row bg-[#0d0f17] text-slate-100">
        <Sidebar userEmail={user.email ?? ""} />
        <main className="flex-1 p-4 pt-16 md:p-8 md:pt-8 min-w-0">
          {/* 공통 원문에서 시작(사이트 띠, 대시보드와 새 글 화면에서만, 관리자만). 키트 화면은 그대로 */}
          <KitStartSlot channel="instagram" />
          {children}
        </main>
      </div>
    </div>
  );
}
