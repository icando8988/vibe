import type { ReactNode } from "react";
import BlogSidebar from "./BlogSidebar";

/** The parent Blog layout has already enforced approved-admin access. */
export default function BlogShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <BlogSidebar />
      <div className="min-w-0 flex-1 bg-slate-50">{children}</div>
    </div>
  );
}
