"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProgramAccess } from "@/kits/threads/lib/access";
import { PROVIDER_MAP } from "@/kits/threads/lib/apiKeys";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { CRONJOB_PROVIDER, ensureMemberSchedulerRunning, memberCronjobKey, memberSchedulerMode, removeMemberScheduler } from "@/kits/threads/lib/posts/memberScheduler";
import { API_KEY_SPECS, saveApiKey, deleteApiKey } from "@/server/distribution/api-keys/service";
import { deleteMemberApiKey, isMemberFirstKey, saveMemberApiKey } from "@/server/member-channels/service";
import { findContentModel } from "@/kits/shared/ai/content-models";
import { saveAiPreference } from "@/server/ai/preferences";

export interface SaveApiKeyState {
  error?: string;
  success?: boolean;
}

const VALID_PROVIDERS = Object.keys(PROVIDER_MAP) as ApiKeyProvider[];
const SETTINGS_PATH = "/admin/automation/threads/settings";

export async function saveApiKeyAction(
  _prevState: SaveApiKeyState,
  formData: FormData,
): Promise<SaveApiKeyState> {
  const user = await requireProgramAccess();
  const provider = String(formData.get("provider")) as ApiKeyProvider;
  const apiKey = String(formData.get("apiKey") ?? "").trim();

  if (!VALID_PROVIDERS.includes(provider)) {
    return { error: "알 수 없는 provider입니다." };
  }
  if (!apiKey) {
    return { error: "API 키를 입력해주세요." };
  }

  const sharedProvider = PROVIDER_MAP[provider];
  if (!API_KEY_SPECS[sharedProvider].pattern.test(apiKey)) return { error: "API 키 형식을 확인해주세요." };

  // 이전 cron-job.org 키로 등록한 작업을 정리한 뒤 새 키를 저장한다.
  const schedulerClient = provider === CRONJOB_PROVIDER ? createAdminClient() as unknown as SupabaseClient : null;
  try {
    if (schedulerClient) await removeMemberScheduler(schedulerClient, user.id, { keepMode: true });
  } catch {
    return { error: "기존 예약 작업을 정리하지 못해 키를 저장하지 않았습니다." };
  }
  // 계정별 키 종류는 내 계정에만 저장(12-12), Threads 앱 키·cron-job.org는 공용 저장소 그대로.
  if (isMemberFirstKey(sharedProvider)) {
    const mine = await saveMemberApiKey(sharedProvider, apiKey);
    if (!mine.ok) return { error: "내 계정 API 키 저장을 완료하지 못했습니다." };
  } else {
    const saved = await saveApiKey(sharedProvider, apiKey);
    if (saved !== "key_saved") return { error: "공용 API 키 저장을 완료하지 못했습니다." };
  }

  try {
    if (schedulerClient && await memberSchedulerMode(schedulerClient, user.id) === "cronjob") {
      const { count } = await schedulerClient.from("threads_posts").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("status", "scheduled");
      const key = await memberCronjobKey(schedulerClient, user.id);
      if ((count ?? 0) > 0 && key) await ensureMemberSchedulerRunning(schedulerClient, user.id, key);
    }
    return { success: true };
  } catch {
    return { success: true, error: "키는 저장했지만 예약 실행 작업을 켜지 못했습니다." };
  } finally {
    revalidatePath(SETTINGS_PATH);
  }
}

export async function deleteApiKeyAction(_prevState: SaveApiKeyState, formData: FormData): Promise<SaveApiKeyState> {
  const user = await requireProgramAccess();
  const provider = String(formData.get("provider")) as ApiKeyProvider;
  const confirm = formData.get("confirm");
  if (!VALID_PROVIDERS.includes(provider) || confirm !== "yes") return { error: "삭제할 API 키와 확인 여부를 확인해주세요." };
  try {
    if (provider === CRONJOB_PROVIDER) await removeMemberScheduler(createAdminClient() as unknown as SupabaseClient, user.id);
    const sharedProvider = PROVIDER_MAP[provider];
    if (isMemberFirstKey(sharedProvider)) {
      const mine = await deleteMemberApiKey(sharedProvider);
      if (!mine.ok) return { error: "내 계정 API 키 삭제를 완료하지 못했습니다." };
    } else {
      const deleted = await deleteApiKey(sharedProvider, confirm);
      if (deleted !== "key_deleted") return { error: "공용 API 키 삭제를 완료하지 못했습니다." };
    }
  } catch {
    return { error: "API 키 삭제를 완료하지 못했습니다." };
  }
  revalidatePath(SETTINGS_PATH);
  return { success: true };
}

export async function saveManualModelAction(formData: FormData): Promise<void> {
  await requireProgramAccess();
  const value = formData.get("model");
  const model = findContentModel(value);
  const notice = model ? await saveAiPreference(`model_${model.provider}`, value) : "pref_invalid";
  if (notice === "pref_saved") revalidatePath(SETTINGS_PATH);
  redirect(`${SETTINGS_PATH}?model=${notice === "pref_saved" ? "saved" : "failed"}#manual-model`);
}
