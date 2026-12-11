/**
 * 홈 콘텐츠 공개 읽기 진입점 — server-only.
 * - 공개 키(publishable) client로 anon 권한 그대로 public.home_content_public()만 부른다. service_role client는 쓰지 않는다.
 * - 세션·쿠키를 쓰지 않는다. 로그인 여부와 상관없이 같은 값을 읽는다.
 * - 실패하지 않는다: 읽지 못하면 HOME_CONTENT_DEFAULTS(지금 홈과 같음).
 */
import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { HomeContent } from "@/lib/content/home-content";
import { supabaseConfigFromEnv } from "@/lib/supabase/config";
import { loadHomeContent, type HomeContentRpcClient } from "./home-content-source-core";

function publicClient(): HomeContentRpcClient | null {
  const config = supabaseConfigFromEnv();
  if (!config) return null;
  return createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function getHomeContent(): Promise<HomeContent> {
  return loadHomeContent(publicClient);
}
