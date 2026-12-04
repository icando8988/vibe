import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import { API_KEY_SPECS, type ApiKeyStatusDto } from "@/server/distribution/api-keys/core";
import { listApiKeyStatus, readOperatorApiKey, serverEffectiveEnv } from "@/server/distribution/api-keys/service";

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

export async function resolveApiKey(_client: SupabaseClient, _actorId: string, provider: ApiKeyProvider): Promise<string | null> {
  return readOperatorApiKey(PROVIDER_MAP[provider]);
}
export const getUserApiKey = resolveApiKey;

export async function getRegisteredProviders(_client: SupabaseClient, _actorId: string): Promise<Set<ApiKeyProvider>> {
  const result = await listApiKeyStatus();
  if (result.status !== "ok") return new Set();
  const configured = new Set(result.keys.filter((key) => key.state !== "missing").map((key) => key.provider));
  return new Set((Object.keys(PROVIDER_MAP) as ApiKeyProvider[]).filter((provider) => configured.has(PROVIDER_MAP[provider])));
}

export type SettingsKey = { state: ApiKeyStatusDto["state"] | "unknown"; maskedValue?: string };

export async function listSettingsKeys(): Promise<{ keys: Map<string, SettingsKey>; writable: boolean }> {
  const result = await listApiKeyStatus();
  if (result.status !== "ok") return { keys: new Map(), writable: false };

  const providers = new Set<string>(Object.values(PROVIDER_MAP));
  const relevantKeys = result.keys.filter(({ provider }) => providers.has(provider));
  const writable = result.storage === "ready";
  const hasPrefixPreview = relevantKeys.some(({ provider, state }) => state === "registered" && provider !== "threads_app_secret");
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
