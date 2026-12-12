import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import { API_KEY_SPECS, type ApiKeyStatusDto } from "@/server/distribution/api-keys/core";
import { listApiKeyStatus, serverEffectiveEnv } from "@/server/distribution/api-keys/service";
import { isMemberFirstKey, listMemberApiKeys, readKeyForOwner } from "@/server/member-channels/service";

export const PROVIDER_MAP = {
  openai: "openai_api_key", gemini: "gemini_api_key", perplexity: "perplexity_api_key",
  threads_app_id: "threads_app_id", threads_app_secret: "threads_app_secret",
  cronjob_org_api_key: "cronjob_org_api_key", pixabay: "pixabay_api_key", pexels: "pexels_api_key",
} as const satisfies Record<ApiKeyProvider, ApiKeyStatusDto["provider"]>;

export const PROVIDER_LABELS: Record<ApiKeyProvider, string> = {
  openai: "OpenAI", gemini: "Google Gemini", perplexity: "Perplexity",
  threads_app_id: "Threads App ID", threads_app_secret: "Threads App Secret",
  cronjob_org_api_key: "cron-job.org", pixabay: "Pixabay", pexels: "Pexels",
};

// 내 계정 키 → 없으면 공용 키(12-12 계정별 키 공유).
export async function resolveApiKey(_client: SupabaseClient, actorId: string, provider: ApiKeyProvider): Promise<string | null> {
  return readKeyForOwner(actorId, PROVIDER_MAP[provider]);
}
export const getUserApiKey = resolveApiKey;

export async function getRegisteredProviders(_client: SupabaseClient, actorId: string): Promise<Set<ApiKeyProvider>> {
  const providers = Object.keys(PROVIDER_MAP) as ApiKeyProvider[];
  const got = await Promise.all(providers.map(async (p) => [p, (await readKeyForOwner(actorId, PROVIDER_MAP[p])) !== null] as const));
  return new Set(got.filter(([, ok]) => ok).map(([p]) => p));
}

/** mine: 내 계정 키 등록됨, shared: 내 키 없이 공용 키(관리자 등록·서버 설정) 사용 중(12-12 계정별 키). */
export type SettingsKey = { state: ApiKeyStatusDto["state"] | "mine" | "shared" | "unknown"; maskedValue?: string };

/**
 * 계정별 키 종류(openai·gemini·perplexity·사진 키)는 내 계정 키 기준으로 보이고 저장·삭제도 내 계정에만 한다.
 * 공용 전용 키(Threads 앱 ID·시크릿, cron-job.org)는 예전처럼 공용 저장소 상태 그대로.
 */
export function mergeSettingsKeys(
  operator: { keys: Map<string, SettingsKey>; writable: boolean },
  member: { ok: boolean; mine: ReadonlySet<string> },
): { keys: Map<string, SettingsKey>; writable: boolean } {
  const keys = new Map<string, SettingsKey>();
  for (const provider of Object.values(PROVIDER_MAP) as string[]) {
    const op = operator.keys.get(provider);
    if (!isMemberFirstKey(provider)) { if (op) keys.set(provider, op); continue; }
    if (member.mine.has(provider)) keys.set(provider, { state: "mine", maskedValue: "••••••••" });
    else if (op && (op.state === "registered" || op.state === "server_env")) keys.set(provider, { state: "shared" });
    else if (member.ok || op) keys.set(provider, { state: "missing" });
  }
  return { keys, writable: operator.writable || member.ok };
}

export async function listSettingsKeys(): Promise<{ keys: Map<string, SettingsKey>; writable: boolean }> {
  const [operator, member] = await Promise.all([listOperatorSettingsKeys(), listMemberApiKeys()]);
  return mergeSettingsKeys(operator, {
    ok: member.ok,
    mine: new Set(member.ok ? member.keys.filter((k) => k.mine).map((k) => k.provider) : []),
  });
}

async function listOperatorSettingsKeys(): Promise<{ keys: Map<string, SettingsKey>; writable: boolean }> {
  const result = await listApiKeyStatus();
  if (result.status !== "ok") return { keys: new Map(), writable: false };

  const providers = new Set<string>(Object.values(PROVIDER_MAP));
  const relevantKeys = result.keys.filter(({ provider }) => providers.has(provider));
  const writable = result.storage === "ready";
  // 계정별 키(AI·사진)는 화면에 앞 글자를 보이지 않으므로(내 키/공용 키 사용 중만) 공용 값을 풀지 않는다.
  const hasPrefixPreview = relevantKeys.some(({ provider, state }) => state === "registered" && provider !== "threads_app_secret" && !isMemberFirstKey(provider));
  const values: Readonly<Record<string, string | undefined>> = writable && hasPrefixPreview ? await serverEffectiveEnv() : {};
  const keys = new Map<string, SettingsKey>(relevantKeys.map(({ provider, state }) => {
    if (state === "missing") return [provider, { state }];
    const envName = API_KEY_SPECS[provider].envName;
    const value = state === "registered" && provider !== "threads_app_secret" ? values[envName] : undefined;
    const maskedValue = value && value !== process.env[envName]?.trim() ? maskApiKey(value) : "••••••••";
    return [provider, { state, maskedValue }];
  }));
  return { keys, writable };
}

export function maskApiKey(key: string): string {
  return `${key.length >= 12 ? key.slice(0, 4) : ""}••••••••`;
}
