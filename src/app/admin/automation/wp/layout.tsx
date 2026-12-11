import type { ReactNode } from "react";
import { KitStartSlot } from "@/app/admin/publish/_source/kit-start-slot";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { Sidebar } from "@/kits/wp/components/layout/Sidebar";
import "./kit-wp.css";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function WpKitLayout({ children }: { children: ReactNode }) {
  const user = await requireProgramAccess();

  return (
    <div className="kit-wp min-h-screen md:flex">
      <Sidebar userEmail={user.email ?? ""} />
      <main className="min-w-0 flex-1 overflow-x-clip px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-[1200px]">
          {/* 공통 원문에서 시작(사이트 띠, 대시보드에서만, 관리자만). 키트 화면은 그대로 */}
          <KitStartSlot channel="wordpress" />
          {children}
        </div>
      </main>
    </div>
  );
}
