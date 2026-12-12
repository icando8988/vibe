import "server-only";
// 구글 블로그 연결(키트 원본 v1.01 googleConnect를 사이트 방식으로 2026-12-12 되살림).
// 회원 본인 구글 OAuth 앱(내 계정 키 google_client_id/secret)으로만 연결한다.
// 연결(토큰)은 계정별 채널 연결 표(member_channel_accounts, channel=blogger)에 암호화 봉투로 저장 — 원본 member_platform_accounts 자리.
// 같은 계정의 다른 채널 프로그램도 다시 묻지 않고 쓴다.
import {
  listChannelAccounts,
  markChannelReconnect,
  readChannelSecret,
  saveChannelAccountFor,
  updateMyChannelAccount,
  deleteMyChannelAccount,
  type MemberChannelAccount,
} from "@/server/member-channels/service";
import { BLOGGER_SCOPE, listBlogs, type BloggerBlog } from "./publish/blogger";
import { PublishError } from "./publish/types";
import type { FetchLike } from "./publish/http";
import { getMemberKey } from "./memberKeys";
import { SITE_URL } from "./deployment";

export const SITE_ORIGIN = SITE_URL; // NEXT_PUBLIC_SITE_URL(구글 콘솔 리디렉션 주소와 같아야 함)
export const GOOGLE_OAUTH_BASE = "/api/automation/wp/oauth/google";
export const GOOGLE_REDIRECT_URI = `${SITE_ORIGIN}${GOOGLE_OAUTH_BASE}/callback`;
export const GOOGLE_SCOPES = ["openid", "email", BLOGGER_SCOPE];
export const OAUTH_COOKIE = "wba_google_oauth";
export const CONNECT_PAGE = "/admin/automation/wp/connect";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";

type Deps = { fetchImpl?: FetchLike; now?: () => number };
export type BloggerAccount = MemberChannelAccount;

export async function getGoogleApp(userId: string) {
  const [clientId, clientSecret] = await Promise.all([getMemberKey(null as never, userId, "google_client_id"), getMemberKey(null as never, userId, "google_client_secret")]);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function authorizeUrl(clientId: string, state: string): string {
  const p = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTHORIZE}?${p.toString()}`;
}

type TokenResponse = { access_token: string; refresh_token?: string; expires_in: number; scope?: string; id_token?: string; error?: string; error_description?: string };

async function tokenRequest(params: Record<string, string>, deps: Deps): Promise<TokenResponse> {
  const f = deps.fetchImpl ?? fetch;
  const res = await f(TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
  const body = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !body.access_token) {
    const code = body.error === "invalid_grant" ? "auth" : body.error === "invalid_client" || body.error === "unauthorized_client" ? "bad_request" : "server";
    const msg =
      body.error === "invalid_grant" ? "구글 연결이 만료됐거나 취소됐습니다. 「구글 연결」을 다시 눌러 주세요."
      : body.error === "invalid_client" ? "구글 앱 Client ID·Secret이 맞지 않습니다. 「AI 키·모델」 화면에서 다시 확인해 주세요."
      : body.error === "redirect_uri_mismatch" ? `구글 앱에 승인된 리디렉션 주소로 ${GOOGLE_REDIRECT_URI} 를 추가해 주세요.`
      : "구글 인증 서버가 응답하지 않았습니다. 잠시 뒤 다시 시도해 주세요.";
    throw new PublishError(code, msg, { status: res.status });
  }
  return body;
}

/** id_token(구글 토큰 창구에서 TLS로 직접 받은 값)에서 계정 번호·이메일만 읽는다 */
export function idTokenClaims(idToken: string | undefined): { sub: string; email: string | null } | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: string; email?: string };
    return payload.sub ? { sub: String(payload.sub), email: payload.email ?? null } : null;
  } catch { return null; }
}

const blogSettings = (a: MemberChannelAccount | null) => {
  const s = (a?.settings ?? {}) as { blog_id?: unknown; blog_name?: unknown; blog_url?: unknown };
  return typeof s.blog_id === "string" ? { blog_id: s.blog_id, blog_name: String(s.blog_name ?? ""), blog_url: String(s.blog_url ?? "") } : {};
};

/** 콜백: 코드 교환 → 블로그 권한 확인 → 계정별 연결 표 저장(블로그 선택은 다음 단계) */
export async function completeGoogleConnect(userId: string, code: string, deps: Deps = {}) {
  const app = await getGoogleApp(userId);
  if (!app) throw new PublishError("bad_request", "구글 앱 Client ID·Secret을 먼저 등록해 주세요.");
  const t = await tokenRequest({ code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: GOOGLE_REDIRECT_URI, grant_type: "authorization_code" }, deps);
  const scopes = (t.scope ?? "").split(" ").filter(Boolean);
  if (!scopes.includes(BLOGGER_SCOPE)) throw new PublishError("forbidden", "구글 블로그 권한을 허용하지 않았습니다. 다시 연결하면서 블로그 권한을 체크해 주세요.");
  const who = idTokenClaims(t.id_token);
  if (!who) throw new PublishError("server", "구글 계정 정보를 확인하지 못했습니다. 다시 시도해 주세요.");
  const now = (deps.now ?? Date.now)();
  // 같은 구글 계정을 다시 연결하면 고른 블로그를 지킨다. 새 갱신 토큰이 없으면 예전 것을 이어 쓴다.
  const prev = await loadBloggerAccount(userId);
  const same = prev && prev.externalId === who.sub ? prev : null;
  const prevSecret = same && !t.refresh_token ? (await readChannelSecret(userId, same.id))?.secret : undefined;
  const saved = await saveChannelAccountFor(userId, {
    channel: "blogger",
    externalId: who.sub,
    label: who.email,
    settings: blogSettings(same),
    scopes: scopes.filter((s) => /^[a-z][a-z0-9_]{0,63}$/.test(s) || s === BLOGGER_SCOPE).map((s) => (s === BLOGGER_SCOPE ? "blogger" : s)).slice(0, 10),
    tokenExpiresAt: new Date(now + t.expires_in * 1000).toISOString(),
    appRef: app.clientId,
    connectedVia: "wp-blogger-auto",
    secret: { access_token: t.access_token, ...(t.refresh_token ?? prevSecret?.refresh_token ? { refresh_token: (t.refresh_token ?? prevSecret?.refresh_token) as string } : {}) },
  });
  if (!saved.ok) throw new PublishError("server", "연결 정보를 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  // 다른 구글 계정으로 다시 연결했으면 이번 연결을 기본으로
  if (!saved.account.isDefault) await updateMyChannelAccount(saved.account.id, { makeDefault: true });
  return { email: who.email };
}

/** 저장된 구글 블로그 연결(기본 연결, 없으면 null) */
export async function loadBloggerAccount(userId: string): Promise<BloggerAccount | null> {
  const r = await listChannelAccounts("blogger", userId);
  if (!r.ok) return null;
  return r.accounts.find((a) => a.isDefault) ?? r.accounts[0] ?? null;
}

/** 쓸 수 있는 액세스 토큰 — 만료 1분 전이면 회원 본인 앱으로 갱신. 같은 앱이 아니면 다시 연결 요청 */
export async function getValidBloggerToken(userId: string, deps: Deps = {}): Promise<{ token: string; account: BloggerAccount }> {
  const account = await loadBloggerAccount(userId);
  if (!account) throw new PublishError("auth", "구글 블로그가 연결돼 있지 않습니다. 「블로그 연결」에서 구글 연결을 눌러 주세요.");
  const opened = await readChannelSecret(userId, account.id);
  if (!opened?.secret.access_token) {
    await markChannelReconnect(userId, account.id, "decrypt_failed");
    throw new PublishError("auth", "구글 연결 정보를 읽지 못했습니다. 「구글 연결」을 다시 눌러 주세요.");
  }
  const now = (deps.now ?? Date.now)();
  const exp = account.tokenExpiresAt ? Date.parse(account.tokenExpiresAt) : 0;
  if (exp - 60_000 > now && !account.needsReconnect) return { token: opened.secret.access_token, account };
  const app = await getGoogleApp(userId);
  const refresh = opened.secret.refresh_token;
  if (!app || app.clientId !== account.appRef || !refresh) {
    await markChannelReconnect(userId, account.id, "key_changed");
    throw new PublishError("auth", "구글 앱 키가 바뀌었거나 연결이 오래됐습니다. 「구글 연결」을 다시 눌러 주세요.");
  }
  try {
    const t = await tokenRequest({ client_id: app.clientId, client_secret: app.clientSecret, refresh_token: refresh, grant_type: "refresh_token" }, deps);
    const tokenExpiresAt = new Date(now + t.expires_in * 1000).toISOString();
    const saved = await saveChannelAccountFor(userId, {
      channel: "blogger", externalId: account.externalId, label: account.label, settings: account.settings,
      scopes: account.grantedScopes, tokenExpiresAt, appRef: account.appRef, connectedVia: account.connectedVia,
      secret: { access_token: t.access_token, refresh_token: t.refresh_token ?? refresh },
    });
    return { token: t.access_token, account: saved.ok ? saved.account : { ...account, tokenExpiresAt } };
  } catch (e) {
    if (e instanceof PublishError && e.code === "auth") await markChannelReconnect(userId, account.id, "provider_auth");
    throw e;
  }
}

/** 내 블로그 목록 */
export async function listMyBlogs(userId: string, deps: Deps = {}): Promise<BloggerBlog[]> {
  const { token } = await getValidBloggerToken(userId, deps);
  return listBlogs(token, { fetchImpl: deps.fetchImpl });
}

/** 올릴 블로그 고르기 — 내 목록에 있는 블로그만 */
export async function selectBlog(userId: string, blogId: string, deps: Deps = {}) {
  const blogs = await listMyBlogs(userId, deps);
  const blog = blogs.find((b) => b.id === blogId);
  if (!blog) throw new PublishError("not_found", "내 블로그 목록에 없는 블로그입니다.");
  const account = await loadBloggerAccount(userId);
  if (!account) throw new PublishError("auth", "구글 블로그가 연결돼 있지 않습니다.");
  const r = await updateMyChannelAccount(account.id, { settings: { ...account.settings, blog_id: blog.id, blog_name: blog.name.slice(0, 200), blog_url: blog.url.slice(0, 500) } });
  if (!r.ok) throw new PublishError("server", "선택을 저장하지 못했습니다.");
  return blog;
}

export async function disconnectBlogger(userId: string, accountId: string): Promise<boolean> {
  const account = await loadBloggerAccount(userId);
  const r = await listChannelAccounts("blogger", userId);
  if (!account || !r.ok || !r.accounts.some((a) => a.id === accountId)) return false;
  return (await deleteMyChannelAccount(accountId)).ok;
}

/** 화면용 연결 상태(토큰 없음) */
export async function bloggerStatus(userId: string) {
  const [account, app] = await Promise.all([loadBloggerAccount(userId), getGoogleApp(userId)]);
  if (!account) return { connected: false as const, hasApp: !!app };
  const s = blogSettings(account);
  return {
    connected: true as const, hasApp: !!app, accountId: account.id, email: account.label, needsReconnect: account.needsReconnect,
    blog: "blog_id" in s && s.blog_id ? { id: s.blog_id, name: s.blog_name, url: s.blog_url } : null,
  };
}
