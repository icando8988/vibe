/**
 * 계정별 API 키·채널 연결 통합 저장 — 앱 쪽 핵심(의존성 주입, 시험 가능). DB: 20261212130000_member_channel_accounts.sql.
 * 주인님 12-12 "각각의 채널에서 API키를 등록하면 사용자별로 그 API키와 연동채널 값을 DB에 저장하고 공유" + "내 채널프로그램안에서만 연동".
 *  - 비밀값은 DISTRIBUTION_TOKEN_KEY 키링의 AES-256-GCM 봉투로만 DB에 보낸다(평문 저장 0). AAD는 소유자·용도·대상에 묶어 다른 행으로 옮겨 붙여도 풀리지 않게.
 *  - 행위자 = 승인 관리자 = 소유자. 다른 계정의 값은 DB 함수가 돌려주지 않는다.
 *  - 키 읽기 순서: 내 계정 키 → 운영자 공용 키·서버 환경값(fallback). 키트들이 같은 함수를 쓰면 한 번 등록한 키를 모든 채널 프로그램이 다시 묻지 않고 쓴다.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { credentialAad, type Keyring, type KeyringResult } from "../distribution/connections/crypto";
import type { ActorResult } from "../distribution/actor-core";

export const MEMBER_API_KEY_PROVIDERS = [
  "openai_api_key", "gemini_api_key", "perplexity_api_key", "anthropic_api_key", "apify_api_key", "youtube_api_key",
  "pixabay_api_key", "pexels_api_key",
  "threads_app_id", "threads_app_secret", "facebook_app_id", "facebook_app_secret", "instagram_unified_config_id",
  "google_client_id", "google_client_secret",
] as const;
export type MemberApiKeyProvider = (typeof MEMBER_API_KEY_PROVIDERS)[number];
export const MEMBER_CHANNELS = ["threads", "instagram", "naver_blog", "tistory", "wordpress", "blogger"] as const;
export type MemberChannel = (typeof MEMBER_CHANNELS)[number];

export function isMemberApiKeyProvider(v: unknown): v is MemberApiKeyProvider {
  return typeof v === "string" && (MEMBER_API_KEY_PROVIDERS as readonly string[]).includes(v);
}
export function isMemberChannel(v: unknown): v is MemberChannel {
  return typeof v === "string" && (MEMBER_CHANNELS as readonly string[]).includes(v);
}

export type RpcLike = { rpc: (fn: string, params: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
export type MemberChannelDeps = {
  resolveActor: () => Promise<ActorResult>;
  getClient: () => RpcLike | null;
  getKeyring: () => KeyringResult;
  /** 내 키가 없을 때 쓰는 공용 키(운영자 저장소·서버 환경값). 없으면 null. */
  fallbackKey?: (provider: MemberApiKeyProvider) => Promise<string | null>;
};

// ------------------------------------------------------------------ 봉투(JSON 한 덩어리)
type Envelope = { key_version: number; aad_version: 1; ciphertext: string; nonce: string; auth_tag: string };
const AAD_V = 1 as const;
const keyBinding = (owner: string, provider: string) => ({ ownerId: owner, channel: "member_api_key", providerAccountId: provider });
const accountBinding = (owner: string, channel: string, externalId: string) => ({ ownerId: owner, channel: `member_channel:${channel}`, providerAccountId: externalId });

export function sealJson(keyring: Keyring, binding: ReturnType<typeof keyBinding>, value: Record<string, string>): Envelope {
  const version = keyring.currentVersion;
  const key = keyring.key(version);
  if (!key) throw new Error("current key missing");
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  c.setAAD(credentialAad(binding, version));
  const ct = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return { key_version: version, aad_version: AAD_V, ciphertext: ct.toString("base64"), nonce: nonce.toString("base64"), auth_tag: c.getAuthTag().toString("base64") };
}

/** 실패는 모두 null(fail closed). 원인·암호문은 밖으로 내지 않는다. */
export function openJson(keyring: Keyring, binding: ReturnType<typeof keyBinding>, env: unknown): Record<string, string> | null {
  if (!env || typeof env !== "object") return null;
  const e = env as Record<string, unknown>;
  if (e.aad_version !== AAD_V || typeof e.key_version !== "number" || typeof e.ciphertext !== "string" || typeof e.nonce !== "string" || typeof e.auth_tag !== "string") return null;
  const key = keyring.key(e.key_version);
  if (!key) return null;
  try {
    const nonce = Buffer.from(e.nonce, "base64");
    const tag = Buffer.from(e.auth_tag, "base64");
    if (nonce.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
    d.setAAD(credentialAad(binding, e.key_version));
    d.setAuthTag(tag);
    const parsed = JSON.parse(Buffer.concat([d.update(Buffer.from(e.ciphertext, "base64")), d.final()]).toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
    return out;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ 공통
export type Fail = { ok: false; reason: "forbidden" | "not_configured" | "invalid_input" | "not_found" | "server" };
const fail = (reason: Fail["reason"]): Fail => ({ ok: false, reason });

async function ready(deps: MemberChannelDeps): Promise<{ ok: true; actorId: string; client: RpcLike; keyring: Keyring } | Fail> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return fail("forbidden");
  const client = deps.getClient();
  const kr = deps.getKeyring();
  if (!client || kr.status !== "ok") return fail("not_configured");
  return { ok: true, actorId: actor.actorId, client, keyring: kr.keyring };
}
async function call(client: RpcLike, fn: string, params: Record<string, unknown>): Promise<{ ok: true; data: unknown } | Fail> {
  const r = await client.rpc(fn, params);
  if (r.error) {
    const code = (r.error as { code?: unknown }).code;
    return fail(code === "42501" ? "forbidden" : code === "22023" ? "invalid_input" : "server");
  }
  return { ok: true, data: r.data };
}

// ------------------------------------------------------------------ API 키
const KEY_VALUE_RE = /^[\x21-\x7e]{4,4096}$/;

export async function saveMemberApiKey(deps: MemberChannelDeps, provider: unknown, value: unknown): Promise<{ ok: true } | Fail> {
  if (!isMemberApiKeyProvider(provider) || typeof value !== "string" || !KEY_VALUE_RE.test(value.trim())) return fail("invalid_input");
  const r = await ready(deps);
  if (!r.ok) return r;
  const env = sealJson(r.keyring, keyBinding(r.actorId, provider), { value: value.trim() });
  const res = await call(r.client, "member_api_key_save", {
    p_actor_id: r.actorId, p_provider: provider, p_key_version: env.key_version, p_aad_version: env.aad_version,
    p_ciphertext: env.ciphertext, p_nonce: env.nonce, p_auth_tag: env.auth_tag,
  });
  return res.ok ? { ok: true } : res;
}

export async function deleteMemberApiKey(deps: MemberChannelDeps, provider: unknown): Promise<{ ok: true; deleted: boolean } | Fail> {
  if (!isMemberApiKeyProvider(provider)) return fail("invalid_input");
  const r = await ready(deps);
  if (!r.ok) return r;
  const res = await call(r.client, "member_api_key_delete", { p_actor_id: r.actorId, p_provider: provider });
  return res.ok ? { ok: true, deleted: res.data === true } : res;
}

export type MemberApiKeyStatus = { provider: MemberApiKeyProvider; mine: boolean; updatedAt: string | null };
/** 화면용: provider마다 내 키 등록 여부만(값 없음). */
export async function listMemberApiKeys(deps: MemberChannelDeps): Promise<{ ok: true; keys: MemberApiKeyStatus[] } | Fail> {
  const r = await ready(deps);
  if (!r.ok) return r;
  const res = await call(r.client, "member_api_key_list", { p_actor_id: r.actorId });
  if (!res.ok) return res;
  const rows = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
  const mine = new Map(rows.filter((x) => isMemberApiKeyProvider(x.provider)).map((x) => [x.provider as string, typeof x.updated_at === "string" ? x.updated_at : null]));
  return { ok: true, keys: MEMBER_API_KEY_PROVIDERS.map((p) => ({ provider: p, mine: mine.has(p), updatedAt: mine.get(p) ?? null })) };
}

/**
 * 서버 내부 전용: 키 하나(내 계정 키 → 없거나 풀리지 않으면 공용 키). 없으면 null. 값을 로그·응답·화면에 싣지 말 것.
 * ownerId는 관리자 확인을 마친 흐름의 현재 사용자 번호여야 한다(DB 함수가 다시 확인).
 */
export async function readMemberApiKey(deps: MemberChannelDeps, ownerId: string, provider: MemberApiKeyProvider): Promise<string | null> {
  const client = deps.getClient();
  const kr = deps.getKeyring();
  if (client && kr.status === "ok") {
    const res = await call(client, "member_api_key_read", { p_owner_id: ownerId, p_provider: provider });
    if (res.ok && res.data) {
      const v = openJson(kr.keyring, keyBinding(ownerId, provider), res.data)?.value;
      if (v && KEY_VALUE_RE.test(v)) return v;
    }
  }
  return deps.fallbackKey ? deps.fallbackKey(provider) : null;
}

// ------------------------------------------------------------------ 채널 연결
export type MemberChannelAccount = {
  id: string; channel: MemberChannel; externalId: string; label: string | null; settings: Record<string, unknown>;
  grantedScopes: string[]; tokenExpiresAt: string | null; appRef: string | null; connectedVia: string | null;
  isDefault: boolean; needsReconnect: boolean; reconnectReason: string | null; hasSecret: boolean; updatedAt: string | null;
};
export function toAccount(x: unknown): MemberChannelAccount | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== "string" || !isMemberChannel(r.channel) || typeof r.external_id !== "string") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id: r.id, channel: r.channel, externalId: r.external_id, label: str(r.label),
    settings: r.settings && typeof r.settings === "object" && !Array.isArray(r.settings) ? (r.settings as Record<string, unknown>) : {},
    grantedScopes: Array.isArray(r.granted_scopes) ? r.granted_scopes.filter((s): s is string => typeof s === "string") : [],
    tokenExpiresAt: str(r.token_expires_at), appRef: str(r.app_ref), connectedVia: str(r.connected_via),
    isDefault: r.is_default === true, needsReconnect: r.needs_reconnect === true, reconnectReason: str(r.reconnect_reason),
    hasSecret: r.has_secret === true, updatedAt: str(r.updated_at),
  };
}

export type SaveAccountInput = {
  channel: MemberChannel; externalId: string; label?: string | null; settings?: Record<string, unknown>;
  scopes?: string[]; tokenExpiresAt?: string | null; appRef?: string | null; connectedVia?: string | null;
  /** 토큰·응용 비밀번호 등. 주면 새 봉투로 바꾸고, 안 주면 기존 비밀 유지. */
  secret?: Record<string, string> | null;
};
const SECRET_KEY_RE = /(token|password|secret|api_key|credential)/;

/** 행위자 확인을 이미 마친 서버 흐름(OAuth 콜백 등)용 — ownerId로 저장. 화면 액션은 saveMyChannelAccount. */
export async function saveChannelAccountFor(deps: MemberChannelDeps, ownerId: string, input: SaveAccountInput): Promise<{ ok: true; account: MemberChannelAccount } | Fail> {
  if (!isMemberChannel(input.channel) || typeof input.externalId !== "string" || !/^[A-Za-z0-9_.:@/+-]{1,200}$/.test(input.externalId)) return fail("invalid_input");
  const settings = input.settings ?? {};
  if (Object.keys(settings).some((k) => !/^[a-z][a-z0-9_]{0,63}$/.test(k) || SECRET_KEY_RE.test(k))) return fail("invalid_input");
  const client = deps.getClient();
  const kr = deps.getKeyring();
  if (!client || kr.status !== "ok") return fail("not_configured");
  const env = input.secret ? sealJson(kr.keyring, accountBinding(ownerId, input.channel, input.externalId), input.secret) : null;
  const res = await call(client, "member_channel_account_save", {
    p_actor_id: ownerId, p_channel: input.channel, p_external_id: input.externalId, p_label: input.label ?? null,
    p_settings: settings, p_scopes: input.scopes ?? [], p_token_expires_at: input.tokenExpiresAt ?? null,
    p_app_ref: input.appRef ?? null, p_connected_via: input.connectedVia ?? null,
    p_key_version: env?.key_version ?? null, p_aad_version: env?.aad_version ?? null, p_ciphertext: env?.ciphertext ?? null,
    p_nonce: env?.nonce ?? null, p_auth_tag: env?.auth_tag ?? null,
  });
  if (!res.ok) return res;
  const account = toAccount(res.data);
  return account ? { ok: true, account } : fail("server");
}

export async function saveMyChannelAccount(deps: MemberChannelDeps, input: SaveAccountInput): Promise<{ ok: true; account: MemberChannelAccount } | Fail> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return fail("forbidden");
  return saveChannelAccountFor(deps, actor.actorId, input);
}

/** 내 연결 목록(비밀 없음). channel을 주면 그 채널만. ownerId를 주면 행위자 확인을 마친 서버 흐름용. */
export async function listChannelAccounts(deps: MemberChannelDeps, channel?: MemberChannel | null, ownerId?: string): Promise<{ ok: true; accounts: MemberChannelAccount[] } | Fail> {
  let owner = ownerId;
  if (!owner) {
    const actor = await deps.resolveActor();
    if (!actor.ok) return fail("forbidden");
    owner = actor.actorId;
  }
  const client = deps.getClient();
  if (!client) return fail("not_configured");
  const res = await call(client, "member_channel_account_list", { p_actor_id: owner, p_channel: channel ?? null });
  if (!res.ok) return res;
  return { ok: true, accounts: (Array.isArray(res.data) ? res.data : []).map(toAccount).filter((a): a is MemberChannelAccount => !!a) };
}

/** 서버 내부 전용: 연결 하나의 비밀값(풀리지 않으면 null → 다시 연결 필요). 값을 로그·응답에 싣지 말 것. */
export async function readChannelSecret(deps: MemberChannelDeps, ownerId: string, accountId: string): Promise<{ account: MemberChannelAccount; secret: Record<string, string> } | null> {
  const client = deps.getClient();
  const kr = deps.getKeyring();
  if (!client || kr.status !== "ok") return null;
  const res = await call(client, "member_channel_account_read_secret", { p_owner_id: ownerId, p_account_id: accountId });
  if (!res.ok || !res.data || typeof res.data !== "object") return null;
  const account = toAccount((res.data as Record<string, unknown>).account);
  if (!account) return null;
  const secret = openJson(kr.keyring, accountBinding(ownerId, account.channel, account.externalId), res.data);
  return secret ? { account, secret } : null;
}

export async function markChannelReconnect(deps: MemberChannelDeps, ownerId: string, accountId: string, reason: string): Promise<boolean> {
  const client = deps.getClient();
  if (!client || !/^[a-z_]{1,40}$/.test(reason)) return false;
  const res = await call(client, "member_channel_account_mark_reconnect", { p_actor_id: ownerId, p_account_id: accountId, p_reason: reason });
  return res.ok && res.data === true;
}

export async function updateMyChannelAccount(deps: MemberChannelDeps, accountId: unknown, patch: { label?: string | null; settings?: Record<string, unknown> | null; makeDefault?: boolean }): Promise<{ ok: true; account: MemberChannelAccount } | Fail> {
  if (typeof accountId !== "string") return fail("invalid_input");
  if (patch.settings && Object.keys(patch.settings).some((k) => !/^[a-z][a-z0-9_]{0,63}$/.test(k) || SECRET_KEY_RE.test(k))) return fail("invalid_input");
  const actor = await deps.resolveActor();
  if (!actor.ok) return fail("forbidden");
  const client = deps.getClient();
  if (!client) return fail("not_configured");
  const res = await call(client, "member_channel_account_update", { p_actor_id: actor.actorId, p_account_id: accountId, p_label: patch.label ?? null, p_settings: patch.settings ?? null, p_make_default: patch.makeDefault ?? false });
  if (!res.ok) return res;
  const account = toAccount(res.data);
  return account ? { ok: true, account } : fail("not_found");
}

export async function deleteMyChannelAccount(deps: MemberChannelDeps, accountId: unknown): Promise<{ ok: true } | Fail> {
  if (typeof accountId !== "string") return fail("invalid_input");
  const actor = await deps.resolveActor();
  if (!actor.ok) return fail("forbidden");
  const client = deps.getClient();
  if (!client) return fail("not_configured");
  const res = await call(client, "member_channel_account_delete", { p_actor_id: actor.actorId, p_account_id: accountId });
  if (!res.ok) return res;
  return res.data === true ? { ok: true } : fail("not_found");
}
