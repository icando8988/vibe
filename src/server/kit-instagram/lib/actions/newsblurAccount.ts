"use server";

import { revalidatePath } from "next/cache";
import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { deleteNewsblurAccount, saveNewsblurAccount } from "@/server/kit-instagram/lib/newsblurStore";
import { newsblurLogin } from "@/server/kit-instagram/lib/ai/collector";

export interface SaveNewsblurAccountState {
  error?: string;
  success?: boolean;
}

export async function saveNewsblurAccountAction(
  _prevState: SaveNewsblurAccountState,
  formData: FormData,
): Promise<SaveNewsblurAccountState> {
  const user = await requireProgramAccess();
  const username = String(formData.get("username") ?? "").trim();
  const password = String(formData.get("password") ?? "").trim();

  if (!username || !password) {
    return { error: "아이디와 비밀번호를 모두 입력해주세요." };
  }

  try {
    // 저장하기 전에 실제로 로그인이 되는지 먼저 확인한다.
    await newsblurLogin(username, password);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "NewsBlur 로그인 확인에 실패했습니다." };
  }

  // 이식: 비밀번호는 암호화해 서버에서만 저장(newsblurStore)
  const saved = await saveNewsblurAccount(user.id, username, password);
  if (!saved.ok) {
    return { error: saved.error };
  }

  revalidatePath("/admin/automation/instagram/candidates");
  return { success: true };
}

export async function deleteNewsblurAccountAction() {
  const user = await requireProgramAccess();
  await deleteNewsblurAccount(user.id);

  revalidatePath("/admin/automation/instagram/candidates");
}
