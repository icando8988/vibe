import "server-only";
import { readKeyForOwner } from "@/server/member-channels/service";
import type { ApiKeyProvider as OperatorProvider } from "@/server/distribution/api-keys/core";

// 키트 원본은 회원별 평문 user_api_keys를 읽었다. 사이트에서는 운영자 암호화 키 저장소
// (distribution_operator_api_keys, 등록 키 → 없으면 서버 환경값)만 읽는다(공통 배정서 2항, Backend 공용 바탕 1판).
export type ApiKeyProvider = "openai" | "anthropic" | "gemini" | "perplexity" | "youtube_api_key" | "pexels" | "apify";

type SupabaseLike = { from: (table: string) => unknown };

const OPERATOR_PROVIDER: Record<ApiKeyProvider, OperatorProvider> = {
  openai: "openai_api_key",
  anthropic: "anthropic_api_key",
  gemini: "gemini_api_key",
  perplexity: "perplexity_api_key",
  youtube_api_key: "youtube_api_key",
  pexels: "pexels_api_key",
  apify: "apify_api_key",
};

/** 키트 호출 모양(supabase, userId, provider)은 그대로 두고 내 계정 키 → 없으면 운영 키 순서로 읽는다(12-12). */
export async function getUserApiKey(_supabase: SupabaseLike, userId: string, provider: ApiKeyProvider): Promise<string | null> {
  const key = OPERATOR_PROVIDER[provider];
  return key ? readKeyForOwner(userId, key) : null;
}

export const resolveApiKey = getUserApiKey;
