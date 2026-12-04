import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiKeyProvider, Database } from "@/server/kit-instagram/types/database.types";
import { readKitKey, registeredKitKeys } from "@/server/kit-instagram/lib/operatorKeys";

export { PROVIDER_LABELS } from "./apiKeyLabels";

// 인스타 키트 v1.11 이식: user_api_keys(회원별 평문 키) 대신 사이트 키 저장소(operatorKeys → readOperatorApiKey).
// 함수 이름·인자는 원본 그대로 두어 부르는 쪽을 바꾸지 않는다(supabase·userId 인자는 쓰지 않음).

export async function getUserApiKey(
  _supabase: SupabaseClient<Database>,
  _userId: string,
  provider: ApiKeyProvider,
): Promise<string | null> {
  return readKitKey(provider);
}

/** 원본: 본인 키만(폴백 없음). 이식: 관리자가 연결 관리 화면에 등록한 운영 키만. 없으면 null → 호출부가 등록 안내. */
export async function resolveApiKey(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: ApiKeyProvider,
): Promise<string | null> {
  return getUserApiKey(supabase, userId, provider);
}

export async function getRegisteredProviders(
  _supabase: SupabaseClient<Database>,
  _userId: string,
): Promise<Set<ApiKeyProvider>> {
  return registeredKitKeys();
}

/** 이식: 키 값은 화면에 넘기지 않는다(앞뒤 글자도 보이지 않게) — 등록 여부만. */
export function maskApiKey(_key: string): string {
  return "등록됨";
}
