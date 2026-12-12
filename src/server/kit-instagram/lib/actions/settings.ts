"use server";

import { revalidatePath } from "next/cache";
import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { KEY_SETTINGS_MESSAGE, memberKeyFor } from "@/server/kit-instagram/lib/operatorKeys";
import { deleteMemberApiKey, saveMemberApiKey } from "@/server/member-channels/service";

// 인스타 키트 v1.11 이식: 원본은 user_api_keys에 회원 키를 평문 저장했다.
// 12-12: AI·사진 키는 내 계정 키 저장소(member_api_keys, 암호화)에 저장·삭제한다(원본처럼 이 화면에서).
// Meta 앱 자격 키·cron-job.org는 공용 OAuth·예약 작업과 같은 값을 써야 해서 예전처럼 관리자 연결 관리 화면에서만.

export interface SaveApiKeyState {
  error?: string;
  success?: boolean;
  notice?: string;
}

function refreshSettings() {
  revalidatePath("/admin/automation/instagram/settings");
  revalidatePath("/admin/automation/instagram/cardnews/settings");
}

export async function saveApiKeyAction(_prevState: SaveApiKeyState, formData: FormData): Promise<SaveApiKeyState> {
  await requireProgramAccess();
  const provider = memberKeyFor(formData.get("provider"));
  if (!provider) return { error: KEY_SETTINGS_MESSAGE };
  const apiKey = String(formData.get("apiKey") ?? "").trim();
  if (!apiKey) return { error: "API 키를 입력해주세요." };
  const saved = await saveMemberApiKey(provider, apiKey);
  if (!saved.ok) return { error: saved.reason === "invalid_input" ? "API 키 형식을 확인해주세요." : "내 계정 API 키 저장을 완료하지 못했습니다." };
  refreshSettings();
  return { success: true, notice: "저장했습니다." };
}

export async function deleteApiKeyAction(_prevState: SaveApiKeyState, formData: FormData): Promise<SaveApiKeyState> {
  await requireProgramAccess();
  const provider = memberKeyFor(formData.get("provider"));
  if (!provider) return { error: KEY_SETTINGS_MESSAGE };
  const deleted = await deleteMemberApiKey(provider);
  if (!deleted.ok) return { error: "내 계정 API 키 삭제를 완료하지 못했습니다." };
  refreshSettings();
  return { success: true, notice: "삭제했습니다." };
}
