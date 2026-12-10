/**
 * HOME-STRAVA 공개 읽기 진입점 — server-only.
 * - 공개 키(publishable) client로 anon 권한 그대로 public.strava_public_snapshot()만 부른다. service_role(secret) client는 쓰지 않는다.
 * - 세션·쿠키를 쓰지 않는다. 로그인 여부와 상관없이 같은 공개값을 읽는다.
 */
import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { StravaPublicSnapshot } from "@/lib/content/strava-public";
import { supabaseConfigFromEnv } from "@/lib/supabase/config";
import { loadStravaPublic, type StravaPublicRpcClient } from "./strava-public-source-core";

function publicClient(): StravaPublicRpcClient | null {
  const config = supabaseConfigFromEnv();
  if (!config) return null;
  return createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function getStravaPublic(): Promise<StravaPublicSnapshot | null> {
  return loadStravaPublic(publicClient);
}
