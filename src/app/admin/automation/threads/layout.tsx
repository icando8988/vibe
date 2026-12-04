import type { ReactNode } from "react";
import { requireProgramAccess } from "@/kits/threads/lib/access";
import { Sidebar } from "@/kits/threads/components/layout/Sidebar";

export const dynamic = "force-dynamic";

export default async function ThreadsKitLayout({ children }: { children: ReactNode }) {
  const admin = await requireProgramAccess();
  return (
    <div className="kit-threads flex min-h-screen flex-col bg-[#171717] text-neutral-100 md:flex-row">
      <Sidebar userEmail={admin.email ?? ""} />
      <main className="min-w-0 max-w-7xl flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
