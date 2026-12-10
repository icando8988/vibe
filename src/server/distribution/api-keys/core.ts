/**
 * 운영자 API 키 저장소 — 판정·암호화·RPC 호출(순수, 시험 대상). 자동화 키트 이식 1단계.
 * 계약: handoff/workspace/.ai/results/BE-API-KEY-REGISTRY-CONTRACT-20261203-CC-BACKEND-01.md
 *
 * - 키트 원본(user_api_keys 평문)을 가져오지 않는다. 값은 AES-256-GCM(DISTRIBUTION_TOKEN_KEY 키링)으로 암호화해 저장한다.
 * - AAD = JSON ["autopost.operator.api_key", 1, provider, key_version] → 다른 provider 행으로 옮긴 암호문은 풀리지 않는다.
 * - 화면에는 키 원문·가린 값·길이를 돌려주지 않는다. 상태(registered / server_env / missing)와 시각만.
 * - 등록한 키는 서버 환경값보다 앞선다(effectiveEnv). 삭제하면 서버 환경값으로 돌아간다.
 * - 이 모듈은 process.env를 읽지 않는다(호출자가 넘긴다).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ActorResult } from "../actor-core";
import type { Keyring, KeyringResult } from "../connections/crypto";
import type { RpcClient } from "../write-runner";

export const API_KEY_PROVIDERS = [
  "openai_api_key",
  "threads_app_id",
  "threads_app_secret",
  // 자동화 키트 세 개(쓰레드 v1.04·인스타 v1.11·블로그 v1.07)가 쓰는 키 — 키트 user_api_keys(평문) 대신 이 암호화 저장소에 둔다(2026-12-04 공용 통합)
  "gemini_api_key",
  "perplexity_api_key",
  "anthropic_api_key",
  "apify_api_key",
  "youtube_api_key",
  "pixabay_api_key",
  "pexels_api_key",
  "cronjob_org_api_key",
  "facebook_app_id",
  "facebook_app_secret",
  // 인스타 통합 로그인(Unified login) 구성 ID — 비밀값 아님(Meta 문서 "config_id isn't a secret"), 다른 키와 같은 저장소에 둔다(2026-12-05)
  "instagram_unified_config_id",
  // 관리자 전용 Strava 연동(주인님 12-09 결정 DEC-STRAVA-ADMIN-ONLY). 토큰은 여기 두지 않고 Strava 전용 표에 같은 키링 봉투로.
  "strava_client_id",
  "strava_client_secret",
] as const;
export type ApiKeyProvider = (typeof API_KEY_PROVIDERS)[number];

type ProviderSpec = { label: string; usedBy: string[]; envName: string; pattern: RegExp };

export const API_KEY_SPECS: Readonly<Record<ApiKeyProvider, ProviderSpec>> = Object.freeze({
  openai_api_key: { label: "OpenAI API 키", usedBy: ["글 생성"], envName: "DISTRIBUTION_OPENAI_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  threads_app_id: { label: "Threads 앱 ID", usedBy: ["Threads 계정 연결"], envName: "THREADS_APP_ID", pattern: /^[0-9]{5,32}$/ },
  threads_app_secret: { label: "Threads 앱 시크릿 코드", usedBy: ["Threads 계정 연결"], envName: "THREADS_APP_SECRET", pattern: /^[A-Za-z0-9]{16,128}$/ },
  gemini_api_key: { label: "Google Gemini API 키", usedBy: ["쓰레드 자동화", "인스타 자동화", "블로그 자동화"], envName: "DISTRIBUTION_GEMINI_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  perplexity_api_key: { label: "Perplexity API 키", usedBy: ["쓰레드 자동화", "인스타 자동화", "블로그 자동화"], envName: "DISTRIBUTION_PERPLEXITY_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  anthropic_api_key: { label: "Anthropic API 키", usedBy: ["인스타 자동화", "블로그 자동화"], envName: "DISTRIBUTION_ANTHROPIC_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  apify_api_key: { label: "Apify API 토큰", usedBy: ["인스타 자동화"], envName: "DISTRIBUTION_APIFY_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  youtube_api_key: { label: "YouTube Data API 키", usedBy: ["블로그 자동화"], envName: "DISTRIBUTION_YOUTUBE_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  pixabay_api_key: { label: "Pixabay API 키", usedBy: ["쓰레드 자동화", "인스타 자동화"], envName: "DISTRIBUTION_PIXABAY_API_KEY", pattern: /^[\x21-\x7e]{10,512}$/ },
  pexels_api_key: { label: "Pexels API 키", usedBy: ["쓰레드 자동화"], envName: "DISTRIBUTION_PEXELS_API_KEY", pattern: /^[\x21-\x7e]{20,512}$/ },
  cronjob_org_api_key: { label: "cron-job.org API 키", usedBy: ["쓰레드 자동화", "인스타 자동화"], envName: "DISTRIBUTION_CRONJOB_ORG_API_KEY", pattern: /^[\x21-\x7e]{16,512}$/ },
  facebook_app_id: { label: "Facebook 앱 ID", usedBy: ["인스타 자동화"], envName: "DISTRIBUTION_FACEBOOK_APP_ID", pattern: /^[0-9]{5,32}$/ },
  facebook_app_secret: { label: "Facebook 앱 시크릿 코드", usedBy: ["인스타 자동화"], envName: "DISTRIBUTION_FACEBOOK_APP_SECRET", pattern: /^[A-Za-z0-9]{16,128}$/ },
  instagram_unified_config_id: { label: "인스타 통합 로그인 구성 ID", usedBy: ["인스타 자동화"], envName: "DISTRIBUTION_INSTAGRAM_UNIFIED_CONFIG_ID", pattern: /^[0-9]{5,32}$/ },
  strava_client_id: { label: "Strava Client ID", usedBy: ["훈련 기록(관리자 전용 Strava 연동)"], envName: "STRAVA_CLIENT_ID", pattern: /^[0-9]{1,15}$/ },
  strava_client_secret: { label: "Strava Client Secret", usedBy: ["훈련 기록(관리자 전용 Strava 연동)"], envName: "STRAVA_CLIENT_SECRET", pattern: /^[A-Za-z0-9]{20,128}$/ },
});

export const API_KEY_RPC = Object.freeze({
  save: "distribution_save_operator_api_key",
  remove: "distribution_delete_operator_api_key",
  list: "distribution_list_operator_api_keys",
  read: "distribution_read_operator_api_keys",
} as const);

export function isApiKeyProvider(v: unknown): v is ApiKeyProvider {
  return typeof v === "string" && (API_KEY_PROVIDERS as readonly string[]).includes(v);
}

// ---------------------------------------------------------------- 암호화
const AAD_LABEL = "autopost.operator.api_key";
const AAD_VERSION = 1 as const;

export type ApiKeyEnvelope = { keyVersion: number; aadVersion: typeof AAD_VERSION; ciphertext: string; nonce: string; tag: string };

function aad(provider: ApiKeyProvider, keyVersion: number): Buffer {
  return Buffer.from(JSON.stringify([AAD_LABEL, AAD_VERSION, provider, keyVersion]), "utf8");
}

export function encryptApiKey(keyring: Keyring, provider: ApiKeyProvider, value: string): ApiKeyEnvelope {
  const version = keyring.currentVersion;
  const key = keyring.key(version);
  if (!key) throw new Error("current key missing");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad(provider, version));
  const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { keyVersion: version, aadVersion: AAD_VERSION, ciphertext: ct.toString("base64"), nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

/** 실패하면 null(키 회전·변조·다른 provider 행). 원인은 담지 않는다. */
export function decryptApiKey(keyring: Keyring, provider: ApiKeyProvider, env: ApiKeyEnvelope): string | null {
  if (env.aadVersion !== AAD_VERSION) return null;
  const key = keyring.key(env.keyVersion);
  if (!key) return null;
  try {
    const nonce = Buffer.from(env.nonce, "base64");
    const tag = Buffer.from(env.tag, "base64");
    if (nonce.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
    d.setAAD(aad(provider, env.keyVersion));
    d.setAuthTag(tag);
    const value = Buffer.concat([d.update(Buffer.from(env.ciphertext, "base64")), d.final()]).toString("utf8");
    return API_KEY_SPECS[provider].pattern.test(value) ? value : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 상태 목록(화면용)
export type ApiKeyStatusDto = {
  provider: ApiKeyProvider;
  label: string;
  usedBy: string[];
  state: "registered" | "server_env" | "missing";
  registeredAt: string | null;
  updatedAt: string | null;
};

export type ApiKeyListResult =
  | { status: "ok"; keys: ApiKeyStatusDto[]; storage: "ready" | "not_ready" }
  | { status: "denied" | "error" };

export type ApiKeyDeps = {
  resolveActor: () => Promise<ActorResult>;
  getClient: () => RpcClient | null;
  getKeyring: () => KeyringResult;
  env: Readonly<Record<string, string | undefined>>;
};

const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;
function iso(v: unknown): string | null {
  return typeof v === "string" && ISO.test(v) && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
}

function envHas(env: ApiKeyDeps["env"], provider: ApiKeyProvider): boolean {
  const v = env[API_KEY_SPECS[provider].envName]?.trim();
  return Boolean(v && API_KEY_SPECS[provider].pattern.test(v));
}

export async function listApiKeyStatus(deps: ApiKeyDeps): Promise<ApiKeyListResult> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  const client = deps.getClient();
  const registered = new Map<ApiKeyProvider, { createdAt: string | null; updatedAt: string | null }>();
  if (client) {
    let res;
    try {
      res = await client.rpc(API_KEY_RPC.list, { p_actor_id: actor.actorId });
    } catch {
      return { status: "error" };
    }
    if (res.error) return { status: errCode(res.error) === "42501" ? "denied" : "error" };
    if (!Array.isArray(res.data)) return { status: "error" };
    for (const row of res.data as Array<Record<string, unknown>>) {
      // 허용한 세 열만 읽는다(암호문 열이 와도 쓰지 않음)
      if (!isApiKeyProvider(row.provider)) continue;
      registered.set(row.provider, { createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) });
    }
  }
  const keys = API_KEY_PROVIDERS.map((provider): ApiKeyStatusDto => {
    const spec = API_KEY_SPECS[provider];
    const r = registered.get(provider);
    return {
      provider,
      label: spec.label,
      usedBy: [...spec.usedBy],
      state: r ? "registered" : envHas(deps.env, provider) ? "server_env" : "missing",
      registeredAt: r?.createdAt ?? null,
      updatedAt: r?.updatedAt ?? null,
    };
  });
  const storage = client && deps.getKeyring().status === "ok" ? "ready" : "not_ready";
  return { status: "ok", keys, storage };
}

// ---------------------------------------------------------------- 저장·삭제
export type ApiKeyWriteNotice = "key_saved" | "key_deleted" | "key_invalid" | "key_storage_not_ready" | "key_denied" | "key_failed";

export async function saveApiKey(deps: ApiKeyDeps, providerRaw: unknown, valueRaw: unknown): Promise<ApiKeyWriteNotice> {
  if (!isApiKeyProvider(providerRaw) || typeof valueRaw !== "string") return "key_invalid";
  const value = valueRaw.trim();
  if (!API_KEY_SPECS[providerRaw].pattern.test(value)) return "key_invalid";
  const actor = await deps.resolveActor();
  if (!actor.ok) return "key_denied";
  const client = deps.getClient();
  const k = deps.getKeyring();
  if (!client || k.status !== "ok") return "key_storage_not_ready";
  const e = encryptApiKey(k.keyring, providerRaw, value);
  try {
    const res = await client.rpc(API_KEY_RPC.save, {
      p_actor_id: actor.actorId,
      p_provider: providerRaw,
      p_key_version: e.keyVersion,
      p_aad_version: e.aadVersion,
      p_ciphertext: e.ciphertext,
      p_nonce: e.nonce,
      p_auth_tag: e.tag,
    });
    if (res.error) return errCode(res.error) === "42501" ? "key_denied" : "key_failed";
    return "key_saved";
  } catch {
    return "key_failed";
  }
}

export async function deleteApiKey(deps: ApiKeyDeps, providerRaw: unknown, confirm: unknown): Promise<ApiKeyWriteNotice> {
  if (!isApiKeyProvider(providerRaw) || confirm !== "yes") return "key_invalid";
  const actor = await deps.resolveActor();
  if (!actor.ok) return "key_denied";
  const client = deps.getClient();
  if (!client) return "key_storage_not_ready";
  try {
    const res = await client.rpc(API_KEY_RPC.remove, { p_actor_id: actor.actorId, p_provider: providerRaw });
    if (res.error) return errCode(res.error) === "42501" ? "key_denied" : "key_failed";
    return "key_deleted";
  } catch {
    return "key_failed";
  }
}

// ---------------------------------------------------------------- 서버 내부: 등록 키를 서버 환경값 위에 덮기
/**
 * 기존 설정 판정 함수(loadThreadsOAuthConfig 등)에 넘길 값 묶음. 관리자 확인을 마친 흐름의 설정 판정 시점에서만 부른다. 실패하면 서버 환경값 그대로(fail open이 아니라
 * 기존 동작 유지 — 등록 키가 없을 때와 같다). 결과 객체를 로그·응답에 싣지 말 것.
 */
export async function effectiveEnv(deps: ApiKeyDeps): Promise<Readonly<Record<string, string | undefined>>> {
  const base = deps.env;
  // 키링이 없으면 DB를 읽지 않는다(등록 키를 풀 수 없음). 관리자 확인은 이 함수를 부르는 흐름이 먼저 한다.
  const k = deps.getKeyring();
  if (k.status !== "ok") return base;
  const client = deps.getClient();
  if (!client) return base;
  let res;
  try {
    res = await client.rpc(API_KEY_RPC.read, {});
  } catch {
    return base;
  }
  if (res.error || !Array.isArray(res.data)) return base;
  const overlay: Record<string, string> = {};
  for (const row of res.data as Array<Record<string, unknown>>) {
    if (!isApiKeyProvider(row.provider)) continue;
    const env: ApiKeyEnvelope = {
      keyVersion: Number(row.key_version),
      aadVersion: row.aad_version === 1 ? 1 : (0 as unknown as 1),
      ciphertext: String(row.ciphertext ?? ""),
      nonce: String(row.nonce ?? ""),
      tag: String(row.auth_tag ?? ""),
    };
    const value = decryptApiKey(k.keyring, row.provider, env);
    if (value) overlay[API_KEY_SPECS[row.provider].envName] = value;
  }
  return Object.freeze({ ...base, ...overlay });
}

function errCode(e: unknown): string | null {
  return e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
}
