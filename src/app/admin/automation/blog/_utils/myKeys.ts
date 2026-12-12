"use server";

import { revalidatePath } from "next/cache";
import { checkProgramAccessApi } from "@/app/admin/automation/blog/_utils/access";
import { listApiKeyStatus } from "@/server/distribution/api-keys/service";
import { deleteMemberApiKey, listMemberApiKeys, saveMemberApiKey } from "@/server/member-channels/service";

// 12-12 계정별 키: 블로그 키트 설정 화면에서 AI 키를 내 계정 키 저장소(member_api_keys, 암호화)에 저장·삭제한다.
// 키트가 읽을 때는 내 키 → 없으면 공용 키(_utils/apiKeys.ts getUserApiKey). 값·앞 글자는 화면에 내려보내지 않는다.

export type MyKeyProvider =
  | "openai_api_key" | "anthropic_api_key" | "gemini_api_key" | "perplexity_api_key"
  | "youtube_api_key" | "pexels_api_key" | "apify_api_key";

const MY_KEY_PROVIDERS: readonly MyKeyProvider[] = [
  "openai_api_key", "anthropic_api_key", "gemini_api_key", "perplexity_api_key", "youtube_api_key", "pexels_api_key", "apify_api_key",
];

export type MyKeyState = { provider: MyKeyProvider; state: "mine" | "shared" | "missing" };
export type MyKeyStates = { ok: true; keys: MyKeyState[] } | { ok: false };
export type MyKeyActionState = { error?: string; success?: boolean; notice?: string };

function isMyKeyProvider(v: unknown): v is MyKeyProvider {
  return typeof v === "string" && (MY_KEY_PROVIDERS as readonly string[]).includes(v);
}

/** 등록 상태만(값 없음). 권한이 없거나 내 계정 저장소를 못 읽으면 ok:false → 화면은 공용 키 화면 링크만. */
export async function getMyKeyStates(): Promise<MyKeyStates> {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return { ok: false };
  const [member, operator] = await Promise.all([listMemberApiKeys(), listApiKeyStatus()]);
  if (!member.ok) return { ok: false };
  const mine = new Set<string>(member.keys.filter((k) => k.mine).map((k) => k.provider));
  const shared = new Set<string>(operator.status === "ok" ? operator.keys.filter((k) => k.state !== "missing").map((k) => k.provider) : []);
  return {
    ok: true,
    keys: MY_KEY_PROVIDERS.map((provider) => ({ provider, state: mine.has(provider) ? "mine" : shared.has(provider) ? "shared" : "missing" })),
  };
}

export async function saveMyKeyAction(_prev: MyKeyActionState, formData: FormData): Promise<MyKeyActionState> {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return { error: access.error };
  const provider = formData.get("provider");
  if (!isMyKeyProvider(provider)) return { error: "알 수 없는 키입니다." };
  const apiKey = String(formData.get("apiKey") ?? "").trim();
  if (!apiKey) return { error: "API 키를 입력해주세요." };
  const saved = await saveMemberApiKey(provider, apiKey);
  if (!saved.ok) return { error: saved.reason === "invalid_input" ? "API 키 형식을 확인해주세요." : "내 계정 API 키 저장을 완료하지 못했습니다." };
  revalidatePath("/admin/automation/blog/settings");
  return { success: true, notice: "저장했습니다." };
}

export async function deleteMyKeyAction(_prev: MyKeyActionState, formData: FormData): Promise<MyKeyActionState> {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return { error: access.error };
  const provider = formData.get("provider");
  if (!isMyKeyProvider(provider)) return { error: "알 수 없는 키입니다." };
  const deleted = await deleteMemberApiKey(provider);
  if (!deleted.ok) return { error: "내 계정 API 키 삭제를 완료하지 못했습니다." };
  revalidatePath("/admin/automation/blog/settings");
  return { success: true, notice: "삭제했습니다." };
}
