"use server";

import { revalidatePath } from "next/cache";
import { requireProgramAccess } from "@/kits/threads/lib/access";
import { createClient } from "@/kits/threads/lib/supabase/server";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { CRONJOB_PROVIDER, ensureMemberSchedulerRunning, memberCronjobKey, memberSchedulerMode, removeMemberScheduler } from "@/kits/threads/lib/posts/memberScheduler";
import { saveApiKey, deleteApiKey } from "@/server/distribution/api-keys/service";

export interface SaveApiKeyState {
  error?: string;
  success?: boolean;
}

const PROVIDER_MAP: Record<ApiKeyProvider, string> = { openai: "openai_api_key", gemini: "gemini_api_key", perplexity: "perplexity_api_key", threads_app_id: "threads_app_id", threads_app_secret: "threads_app_secret", cronjob_org_api_key: "cronjob_org_api_key", pixabay: "pixabay_api_key", pexels: "pexels_api_key" };
const VALID_PROVIDERS = Object.keys(PROVIDER_MAP) as ApiKeyProvider[];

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

  const supabase = await createClient();
  // 관리자 cron-job.org 키를 바꾸면 기존 회원 작업을 정리하고(방식·일시정지 유지), 남은 예약이 있으면 새 계정으로 다시 켠다(v1.19).
  const service = createAdminClient() as unknown as SupabaseClient;
  if (provider === CRONJOB_PROVIDER) await removeMemberScheduler(service, user.id, { keepMode: true });
  const saved = await saveApiKey(PROVIDER_MAP[provider], apiKey);
  if (saved !== "key_saved") return { error: "공용 API 키 저장을 완료하지 못했습니다." };
  if (provider === CRONJOB_PROVIDER && (await memberSchedulerMode(service, user.id)) === "cronjob") {
    const { count } = await service.from("threads_posts").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("status", "scheduled");
    const key = await memberCronjobKey(service, user.id);
    if ((count ?? 0) > 0 && key) {
      try { await ensureMemberSchedulerRunning(service, user.id, key); } catch (err) { return { error: `키는 저장했지만 예약 실행 작업을 켜지 못했습니다. ${err instanceof Error ? err.message : ""}`.trim() }; }
    }
  }

  revalidatePath("/admin/automation/threads/settings");
  return { success: true };
}

export async function deleteApiKeyAction(formData: FormData) {
  const user = await requireProgramAccess();
  const provider = String(formData.get("provider")) as ApiKeyProvider;
  const supabase = await createClient();
  // 관리자 cron-job.org 키를 지우면 회원 작업·연결도 정리하고 실행 방식을 기본(Vercel)으로 되돌린다(v1.19).
  if (provider === CRONJOB_PROVIDER) await removeMemberScheduler(createAdminClient() as unknown as SupabaseClient, user.id);

  await deleteApiKey(PROVIDER_MAP[provider], "on");

  revalidatePath("/admin/automation/threads/settings");
}
