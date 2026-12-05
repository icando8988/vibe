import { redirect } from "next/navigation";

/** 예전 대시보드 주소. 키트 원본처럼 대시보드는 /admin/automation/threads(첫 화면)이므로 옛 링크는 그쪽으로 넘긴다. */
export default function ThreadsOverviewRedirect(): never {
  redirect("/admin/automation/threads");
}
