import "server-only";
import { createAdminClient } from "@/server/kit-instagram/lib/supabase/admin";
import { openKitSecret, sealKitSecret } from "@/server/kit-instagram/lib/secretBox";
import type { InstagramAuthMethod } from "@/server/kit-instagram/types/database.types";

// 인스타 키트 v1.11 이식: insta_accounts(이 프로그램 표)는 서버(서비스 키)에서만 읽고 쓴다(authenticated 권한 0).
// access_token은 secretBox 봉투로 암호화 저장하고, 읽을 때 풀리지 않으면 "연결 없음"으로 본다(fail closed → 다시 연결).

export type InstaAccountRow = {
  ig_user_id: string;
  ig_username: string | null;
  page_id: string | null;
  access_token: string;
  token_expires_at: string | null;
  auth_method: InstagramAuthMethod;
};

export const TOKEN_STORE_NOT_READY = "토큰을 안전하게 저장할 준비가 되지 않았습니다. 서버 암호화 키(DISTRIBUTION_TOKEN_KEY) 설정을 확인해 주세요.";

export async function saveInstaAccount(userId: string, row: InstaAccountRow): Promise<{ error: string | null }> {
  const sealed = sealKitSecret(userId, "instagram_access_token", row.access_token);
  if (!sealed) return { error: TOKEN_STORE_NOT_READY };
  const { error } = await createAdminClient()
    .from("insta_accounts")
    .upsert({ user_id: userId, ...row, access_token: sealed }, { onConflict: "user_id" });
  return { error: error ? "Instagram 연결 정보를 저장하지 못했습니다." : null };
}

export async function deleteInstaAccount(userId: string): Promise<void> {
  await createAdminClient().from("insta_accounts").delete().eq("user_id", userId);
}

/** 토큰을 푼 연결 정보. 없거나 풀리지 않으면 null. */
export async function readInstaAccount(userId: string): Promise<InstaAccountRow | null> {
  const { data, error } = await createAdminClient()
    .from("insta_accounts")
    .select("ig_user_id, ig_username, page_id, access_token, token_expires_at, auth_method")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data?.ig_user_id) return null;
  const token = openKitSecret(userId, "instagram_access_token", data.access_token);
  if (!token) return null;
  return { ...data, access_token: token } as InstaAccountRow;
}
