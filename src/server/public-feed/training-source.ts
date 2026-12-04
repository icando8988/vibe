/**
 * HOME-08 승인 훈련 기록 공개 읽기 진입점 — server-only(B2).
 * - 공개 키(publishable) client로 anon 권한 그대로 public.training_public_snapshot()만 부른다.
 *   service_role(secret) client는 쓰지 않는다(lib/supabase/admin.ts: 공개 읽기 예외를 넓히지 않음. DB도 service_role 실행 권한을 주지 않음).
 * - 세션·쿠키를 쓰지 않는다. 그래서 로그인 여부와 상관없이 같은 공개값을 읽는다.
 * - 결과는 TrainingPublicSource(계약 r2 공개 7개 필드 또는 null). 홈은 이 값을 trainingCard(src, now)에 그대로 넘긴다.
 */
import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { TrainingPublicSource } from "@/lib/content/training-public";
import { supabaseConfigFromEnv } from "@/lib/supabase/config";
import { loadTrainingPublicSource, type TrainingPublicRpcClient } from "./training-source-core";

function publicClient(): TrainingPublicRpcClient | null {
  const config = supabaseConfigFromEnv();
  if (!config) return null;
  return createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function getTrainingPublicSource(): Promise<TrainingPublicSource> {
  return loadTrainingPublicSource(publicClient);
}
