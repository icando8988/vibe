"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { resolveApiKey, resolveMetaAppPair, PROVIDER_LABELS } from "@/server/kit-instagram/lib/apiKeys";
import { META_APP_PAIR_MISSING } from "@/server/kit-instagram/lib/metaAppPair";
import { UNIFIED_CONFIG_ID_PATTERN, getFacebookAuthorizeUrl, getInstagramAuthorizeUrl, getUnifiedAuthorizeUrl } from "@/server/kit-instagram/lib/instagram/client";
import { FACEBOOK_REDIRECT_FOR, INSTAGRAM_REDIRECT_FOR, UNIFIED_REDIRECT_NEW, type CallbackMode } from "@/server/kit-instagram/lib/oauthRedirect";
import { PENDING_INSTAGRAM_CONNECTION_COOKIE, openPendingConnection, pendingAuthMethod, type PendingInstagramConnection } from "@/server/kit-instagram/lib/instagram/pendingConnection";
import { deleteInstaAccount, saveInstaAccount } from "@/server/kit-instagram/lib/instagram/accountStore";
import type { InstagramAuthMethod } from "@/server/kit-instagram/types/database.types";
import { deleteSharedInstagramAccount, saveSharedInstagramAccount } from "@/server/kit-instagram/lib/instagram/memberAccount";

/**
 * 인스타그램 연결을 시작한다. formData의 hidden "method" 필드로 방식을 고른다.
 * 두 방식 모두 회원 본인 Meta 앱(App ID/Secret)이 먼저 등록되어 있어야 한다(운영자 공용 앱 없음).
 * - facebook_login: Facebook 로그인 + 페이지에 연결된 인스타그램 비즈니스 계정.
 * - instagram_login: Instagram API with Instagram Login.
 * - unified_login: Meta "API setup with Unified login"(2026-12-05). 앱 ID는 facebook_login과 같은 쌍(resolveMetaAppPair),
 *   구성 ID(unified_config_id)가 더 필요하다. 다른 form 필드는 없다(callback 값 무시).
 */
export async function connectInstagramAccountAction(formData: FormData) {
  const user = await requireProgramAccess();
  const rawMethod = String(formData.get("method") ?? "facebook_login");
  // 모르는 값은 예전처럼 Facebook 페이지 방식으로(세 값만 허용)
  const method: InstagramAuthMethod = rawMethod === "instagram_login" || rawMethod === "unified_login" ? rawMethod : "facebook_login";
  const usesFacebookApp = method !== "instagram_login";

  const supabase = await createClient();
  // Facebook 로그인·통합 로그인: 콜백이 코드를 바꿀 때와 같은 "같은 칸 쌍"(ID·시크릿 둘 다 있는 쌍, Facebook 앱 우선)의 ID로 인증한다(2026-12-05).
  //   예전엔 facebook_app_id만 있고 시크릿이 없어도 그 ID로 보내 콜백에서 실패했다.
  // Instagram 로그인 방식은 Instagram 앱 ID(meta_app_id) — 그대로.
  const appId = usesFacebookApp
    ? ((await resolveMetaAppPair(supabase, user.id))?.appId ?? null)
    : await resolveApiKey(supabase, user.id, "meta_app_id");
  if (!appId) {
    redirect(
      `/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent(
        usesFacebookApp ? META_APP_PAIR_MISSING : `${PROVIDER_LABELS.meta_app_id}가 없습니다. 설정 페이지에서 본인 Meta 앱 값을 먼저 등록해주세요.`,
      )}`,
    );
  }

  // CSRF 방지 및 콜백에서 사용자를 식별하기 위한 state 값 (user.id를 그대로 사용)
  // 기본은 회원 앱에 예전부터 등록된 옛 콜백, [새 주소로 연결](callback=new)은 새 콜백으로 인증한다(두 주소 동시 지원)
  const callbackMode: CallbackMode = formData.get("callback") === "new" ? "new" : "old";
  if (method === "unified_login") {
    const configId = (await resolveApiKey(supabase, user.id, "unified_config_id"))?.trim() ?? "";
    if (!UNIFIED_CONFIG_ID_PATTERN.test(configId)) {
      redirect(
        `/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent(
          `${PROVIDER_LABELS.unified_config_id}가 없거나 숫자가 아닙니다. 연결 관리 화면에서 Meta 앱 통합 로그인 구성 ID를 먼저 등록해주세요.`,
        )}`,
      );
    }
    redirect(getUnifiedAuthorizeUrl(user.id, appId, configId, UNIFIED_REDIRECT_NEW));
  }
  if (method === "instagram_login") redirect(getInstagramAuthorizeUrl(user.id, appId, INSTAGRAM_REDIRECT_FOR(callbackMode)));
  redirect(getFacebookAuthorizeUrl(user.id, appId, FACEBOOK_REDIRECT_FOR(callbackMode)));
}

/** accounts/select 화면에서 사용자가 계정을 확정 선택했을 때만 실제로 DB에 저장한다(facebook_login·unified_login — 쿠키의 authMethod로 가른다). */
export async function confirmInstagramAccountAction(formData: FormData) {
  const user = await requireProgramAccess();
  const pageId = String(formData.get("pageId") ?? "");
  const cookieStore = await cookies();
  const raw = cookieStore.get(PENDING_INSTAGRAM_CONNECTION_COOKIE)?.value;

  if (!raw) {
    redirect(`/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent("연결 세션이 만료되었습니다. 다시 시도해주세요.")}`);
  }

  // 이식: 쿠키는 봉투(회원 id에 묶임) — 풀리지 않으면 다시 연결
  const opened = openPendingConnection(user.id, raw);
  if (!opened) {
    cookieStore.delete(PENDING_INSTAGRAM_CONNECTION_COOKIE);
    redirect(`/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent("연결 세션을 해석하지 못했습니다. 다시 시도해주세요.")}`);
  }
  const pending: PendingInstagramConnection = opened;

  const chosen = pending.candidates.find((c) => c.pageId === pageId);
  if (!chosen) {
    redirect(`/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent("선택한 페이지를 찾지 못했습니다. 다시 시도해주세요.")}`);
  }

  const method = pendingAuthMethod(pending);
  // 통합 로그인: 페이지 없음(page_id null), 시스템 사용자 토큰은 만료 없음(null) — 만료 값이 오면 그대로 적는다
  const pageIdToSave = method === "unified_login" ? null : chosen.pageId;
  const tokenExpiresAt =
    pending.expiresInSeconds && pending.expiresInSeconds > 0 ? new Date(Date.now() + pending.expiresInSeconds * 1000).toISOString() : null;
  const supabase = await createClient();
  // 이식: 토큰은 암호화해 서버(서비스 키)에서만 저장(accountStore)
  const { error } = await saveInstaAccount(user.id, {
    ig_user_id: chosen.igUserId,
    ig_username: chosen.igUsername,
    page_id: pageIdToSave,
    auth_method: method,
    access_token: pending.accessToken,
    token_expires_at: tokenExpiresAt,
  });

  cookieStore.delete(PENDING_INSTAGRAM_CONNECTION_COOKIE);

  if (error) {
    redirect(`/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent(error)}`);
  }

  // v1.30: 공용 연결 계정에도 저장(이중 기록) — 콜백과 같은 순서로 앱 ID를 고른다
  await saveSharedInstagramAccount({
    userId: user.id,
    igUserId: chosen.igUserId,
    username: chosen.igUsername ?? null,
    pageId: pageIdToSave,
    authMethod: method,
    accessToken: pending.accessToken,
    tokenExpiresAt,
    appId: (await resolveMetaAppPair(supabase, user.id))?.appId ?? null,
  });

  revalidatePath("/admin/automation/instagram/settings");
  redirect("/admin/automation/instagram/settings?connected=1");
}

export async function disconnectInstagramAccountAction() {
  const user = await requireProgramAccess();
  await deleteInstaAccount(user.id);
  // v1.30: 공용 연결 계정도 함께 해제(남겨 두면 해제해도 계속 연결된 상태로 보임)
  await deleteSharedInstagramAccount(user.id);

  revalidatePath("/admin/automation/instagram/settings");
}
