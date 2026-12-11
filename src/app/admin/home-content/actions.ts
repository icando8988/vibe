"use server";
/**
 * 홈 콘텐츠 관리자 서버 액션. 화면(page)과 메뉴는 Front 담당이다.
 * - useActionState용 (prev, formData) => HomeContentFormState.
 * - 실패: 안내 코드·문제 칸·seq+1을 돌려준다(입력 원문은 담지 않는다).
 * - 성공: 관리자 화면과 홈을 다시 그리게 하고 /admin/home-content?notice=saved|unchanged 로 이동한다.
 * 양식 칸 이름과 규칙은 src/server/home-content/admin-core.ts의 parseHomeContentForm 주석이 기준이다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { homeContentFailureState, parseHomeContentForm, runHomeContentSave, type HomeContentFormState } from "@/server/home-content/admin-core";
import { homeContentAdminDeps } from "@/server/home-content/admin";

const ADMIN_PATH = "/admin/home-content";

export async function saveHomeContentAction(prev: HomeContentFormState, fd: FormData): Promise<HomeContentFormState> {
  const out = await runHomeContentSave(homeContentAdminDeps, parseHomeContentForm(fd));
  if (out.status === "ok") {
    revalidatePath(ADMIN_PATH);
    revalidatePath("/");
    redirect(`${ADMIN_PATH}?notice=${out.changed ? "saved" : "unchanged"}`);
  }
  return homeContentFailureState(out, prev);
}
