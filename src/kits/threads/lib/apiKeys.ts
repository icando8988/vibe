import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import { API_KEY_PROVIDERS } from "@/server/distribution/api-keys/core";
import { listApiKeyStatus, readOperatorApiKey } from "@/server/distribution/api-keys/service";

const PROVIDER_MAP: Record<ApiKeyProvider, (typeof API_KEY_PROVIDERS)[number]> = {
  openai: "openai_api_key", gemini: "gemini_api_key", perplexity: "perplexity_api_key",
  threads_app_id: "threads_app_id", threads_app_secret: "threads_app_secret",
  cronjob_org_api_key: "cronjob_org_api_key", pixabay: "pixabay_api_key", pexels: "pexels_api_key",
};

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
  return new Set((Object.entries(PROVIDER_MAP) as [ApiKeyProvider, (typeof API_KEY_PROVIDERS)[number]][])
    .filter(([, provider]) => configured.has(provider)).map(([provider]) => provider));
}

export function maskApiKey(key: string): string {
  if (key.length <= 8) return "••••••••";
  return `${key.slice(0, 6)}${"•".repeat(8)}${key.slice(-4)}`;
}
