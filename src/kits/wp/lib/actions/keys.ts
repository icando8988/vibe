"use server";

// 앱 안 키 등록 — 내 계정 키 저장소(member_api_keys, 암호화)에 저장한다(키트 원본 user_api_keys 평문 표 대신, 2026-12-12).
// 읽을 때 내 키가 없으면 사이트 운영자 공용 키를 쓴다. 화면에는 등록 여부만 보인다(값은 다시 내려주지 않음).
import { revalidatePath } from "next/cache";
import { IS_STANDALONE } from "@/kits/wp/lib/deployment";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { GOOGLE_KEY_PATTERNS, isMemberKeyProvider, PROVIDER_MAP } from "@/kits/wp/lib/memberKeys";
import { API_KEY_SPECS, type ApiKeyProvider } from "@/server/distribution/api-keys/service";
import { deleteMemberApiKey, saveMemberApiKey } from "@/server/member-channels/service";

const SETTINGS_PATH = "/admin/automation/wp/settings";

export interface KeyActionState {
  error?: string;
  ok?: string;
}

export async function saveKeyAction(_prev: KeyActionState, formData: FormData): Promise<KeyActionState> {
  if (!IS_STANDALONE) return { error: "키 등록은 메인 사이트에서 합니다." };
  await requireProgramAccess();
  const provider = String(formData.get("provider") ?? "");
  const apiKey = String(formData.get("api_key") ?? "").trim();
  if (!isMemberKeyProvider(provider)) return { error: "알 수 없는 키 종류입니다." };
  if (apiKey.length < 8 || apiKey.length > 500 || /\s/.test(apiKey)) return { error: "키 값을 다시 확인해 주세요(공백 없이 붙여 넣기)." };
  const sharedProvider = PROVIDER_MAP[provider];
  const pattern = GOOGLE_KEY_PATTERNS[provider] ?? API_KEY_SPECS[sharedProvider as ApiKeyProvider]?.pattern;
  if (!pattern || !pattern.test(apiKey)) return { error: "키 값을 다시 확인해 주세요(공백 없이 붙여 넣기)." };
  const saved = await saveMemberApiKey(sharedProvider, apiKey);
  if (!saved.ok) return { error: saved.reason === "not_configured" ? "서버 암호화 키가 설정되지 않아 저장하지 못했습니다." : "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
  revalidatePath(SETTINGS_PATH);
  return { ok: "저장했습니다." };
}

export async function deleteKeyAction(_prev: KeyActionState, formData: FormData): Promise<KeyActionState> {
  if (!IS_STANDALONE) return { error: "키 삭제는 메인 사이트에서 합니다." };
  await requireProgramAccess();
  const provider = String(formData.get("provider") ?? "");
  if (!isMemberKeyProvider(provider)) return { error: "알 수 없는 키 종류입니다." };
  // 내 계정 키만 지운다(운영자 공용 키는 API 키 관리 화면에서).
  const deleted = await deleteMemberApiKey(PROVIDER_MAP[provider]);
  if (!deleted.ok) return { error: "지우지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
  if (!deleted.deleted) return { error: "내 계정에 저장한 키가 없습니다(공용 키는 API 키 관리 화면에서 지웁니다)." };
  revalidatePath(SETTINGS_PATH);
  return { ok: "지웠습니다." };
}
