"use server";
/**
 * 최신콘텐츠 노출 관리 서버 액션. 화면(page)과 메뉴는 Front 담당이다.
 * - useActionState용 (prev, formData) => LatestContentVisibilityState.
 * - 양식 칸: key(목록의 key 그대로), hidden("1" = 노출 중지, "0" = 다시 노출).
 * - 바뀌었으면(hidden·shown) 공개 화면과 관리자 화면을 다시 그리게 한다(즉시 반영).
 */
import { revalidatePath } from "next/cache";
import { parseLatestContentVisibilityForm, type LatestContentVisibilityState } from "@/server/latest-content/admin-core";
import { runLatestContentVisibility } from "@/server/latest-content/admin-run";
import { latestContentAdminDeps } from "@/server/latest-content/admin";

export async function setLatestContentVisibilityAction(prev: LatestContentVisibilityState, fd: FormData): Promise<LatestContentVisibilityState> {
  const out = await runLatestContentVisibility(latestContentAdminDeps, parseLatestContentVisibilityForm(fd), prev);
  if (out.notice === "hidden" || out.notice === "shown") {
    revalidatePath("/latest-content");
    revalidatePath("/admin/latest-content");
  }
  return out;
}
