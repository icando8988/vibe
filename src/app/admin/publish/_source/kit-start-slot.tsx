import { CHANNEL_LABEL } from "@/components/common-source/labels";
import { KitStartBar } from "@/components/common-source/kit-start-bar";
import { getViewer } from "@/lib/auth/viewer";
import { pickerHref } from "./form";

type StartChannel = "threads" | "instagram" | "naver_blog" | "wordpress";
/**
 * 채널 입구와 새 글 화면 주소(키트 틀 안에서 이 주소일 때만 띠를 보인다). 인스타·워드프레스 첫 주소는 대시보드로 넘어간다.
 * 워드프레스는 입구만(키트 원고의 공통 원문 저장은 별도 서버 계약 뒤).
 */
export const KIT_START_PATHS: Record<StartChannel, readonly string[]> = {
  threads: ["/admin/automation/threads", "/admin/automation/threads/posts/new"],
  instagram: ["/admin/automation/instagram/dashboard", "/admin/automation/instagram/posts/new"],
  naver_blog: ["/admin/automation/blog", "/admin/automation/blog/write/ai-form"], // /blog/write는 ai-form으로 넘어간다(실제 도착 주소)
  wordpress: ["/admin/automation/wp/dashboard"],
};

/**
 * 키트 틀(사이트 쪽) 안 '공통 원문에서 시작' 자리. 승인 관리자만(원문 고르기는 관리자 화면이다), 아니면 아무것도 그리지 않는다.
 * 키트 화면 안쪽(page.tsx)은 그대로다.
 */
export async function KitStartSlot({ channel }: { channel: StartChannel }) {
  let viewer;
  try {
    viewer = await getViewer();
  } catch {
    return null;
  }
  if (!(viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin"))) return null;
  return <KitStartBar label={CHANNEL_LABEL[channel]} href={pickerHref(channel)} paths={KIT_START_PATHS[channel]} />;
}
