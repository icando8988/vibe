import { redirect } from "next/navigation";

/**
 * /admin — 관리 홈 화면은 두지 않는다(주인님 12-03 "관리홈페이지는 필요 없어",
 * "관리자 로그인하면 바로 콘텐츠 배포 페이지로 보이게 해줘").
 * 로그인 뒤 이동과 화면 곳곳의 "관리" 링크가 /admin을 가리키므로, 여기서 콘텐츠 배포로 넘긴다.
 * 권한 판정은 /admin/distribution 쪽(콘솔 틀)이 그대로 맡는다.
 */
export const dynamic = "force-dynamic";

export default function AdminPage(): never {
  redirect("/admin/distribution");
}
