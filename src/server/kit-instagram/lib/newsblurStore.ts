import "server-only";
import { createAdminClient } from "@/server/kit-instagram/lib/supabase/admin";
import { openKitSecret, sealKitSecret } from "@/server/kit-instagram/lib/secretBox";

// 인스타 키트 v1.11 이식: NewsBlur 계정은 서버(서비스 키)에서만 읽고 쓴다. 표 insta_newsblur_accounts는 authenticated 권한 0.
// 비밀번호는 secretBox 봉투로 암호화 저장(평문 저장 금지 — 주인님 12-03, Claude-IT12master msg_26278fb4a01d (다)).

export type NewsblurSaveResult = { ok: true } | { ok: false; error: string };

export async function saveNewsblurAccount(userId: string, username: string, password: string): Promise<NewsblurSaveResult> {
  const sealed = sealKitSecret(userId, "newsblur_password", password);
  if (!sealed) return { ok: false, error: "비밀번호를 안전하게 저장할 준비가 되지 않았습니다. 관리자에게 서버 암호화 키 설정을 확인해 달라고 알려주세요." };
  const { error } = await createAdminClient()
    .from("insta_newsblur_accounts")
    .upsert({ user_id: userId, username, password: sealed }, { onConflict: "user_id" });
  if (error) return { ok: false, error: "NewsBlur 계정을 저장하지 못했습니다." };
  return { ok: true };
}

export async function deleteNewsblurAccount(userId: string): Promise<void> {
  await createAdminClient().from("insta_newsblur_accounts").delete().eq("user_id", userId);
}

/** 연결 여부와 아이디만(화면 표시용). */
export async function readNewsblurUsername(userId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("insta_newsblur_accounts").select("username").eq("user_id", userId).maybeSingle();
  return data?.username ?? null;
}

/** 로그인에 쓸 아이디·비밀번호. 저장된 값이 봉투가 아니거나 풀리지 않으면 needsReconnect. */
export async function readNewsblurCredentials(
  userId: string,
): Promise<{ status: "none" } | { status: "needs_reconnect" } | { status: "ok"; username: string; password: string }> {
  const { data } = await createAdminClient().from("insta_newsblur_accounts").select("username, password").eq("user_id", userId).maybeSingle();
  if (!data) return { status: "none" };
  const password = openKitSecret(userId, "newsblur_password", data.password);
  if (!password) return { status: "needs_reconnect" };
  return { status: "ok", username: data.username, password };
}

export const NEWSBLUR_RECONNECT_MESSAGE = "저장된 NewsBlur 연결을 읽지 못했습니다. 연결을 해제하고 다시 연결해 주세요.";
