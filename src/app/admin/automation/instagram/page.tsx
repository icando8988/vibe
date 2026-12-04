import { redirect } from "next/navigation";

// 인스타 자동화 첫 주소 — 키트 원본 루트(app/page.tsx)처럼 대시보드로 보낸다(로그인·관리자 확인은 layout.tsx).
// 이식 전 준비 중 화면(AutomationPreparing)을 대신한다.
export const dynamic = "force-dynamic";

export default function Page() {
  redirect("/admin/automation/instagram/dashboard");
}
