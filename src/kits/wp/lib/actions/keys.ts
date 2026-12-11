"use server";

// 앱 안 키 등록 — 사이트 운영자 키 저장소(암호화)에 저장한다(키트 원본 user_api_keys 평문 표 대신).
// 화면에는 등록 여부만 보인다(값은 다시 내려주지 않음).
import { revalidatePath } from "next/cache";
import { IS_STANDALONE } from "@/kits/wp/lib/deployment";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { isMemberKeyProvider, PROVIDER_MAP } from "@/kits/wp/lib/memberKeys";
import { API_KEY_SPECS, saveApiKey, deleteApiKey } from "@/server/distribution/api-keys/service";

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
  if (!API_KEY_SPECS[sharedProvider].pattern.test(apiKey)) return { error: "키 값을 다시 확인해 주세요(공백 없이 붙여 넣기)." };
  const saved = await saveApiKey(sharedProvider, apiKey);
  if (saved !== "key_saved") return { error: "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
  revalidatePath(SETTINGS_PATH);
  return { ok: "저장했습니다." };
}

export async function deleteKeyAction(_prev: KeyActionState, formData: FormData): Promise<KeyActionState> {
  if (!IS_STANDALONE) return { error: "키 삭제는 메인 사이트에서 합니다." };
  await requireProgramAccess();
  const provider = String(formData.get("provider") ?? "");
  if (!isMemberKeyProvider(provider)) return { error: "알 수 없는 키 종류입니다." };
  // 키트 화면에는 삭제 확인 칸이 없어(지우기 단추 하나) 공용 삭제 함수의 확인 값 "yes"를 여기서 넘긴다.
  const deleted = await deleteApiKey(PROVIDER_MAP[provider], "yes");
  if (deleted !== "key_deleted") return { error: "지우지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
  revalidatePath(SETTINGS_PATH);
  return { ok: "지웠습니다." };
}
