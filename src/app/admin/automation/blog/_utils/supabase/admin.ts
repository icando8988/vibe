import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";

/** Shared service-role client. Each Blog API handler must pass the admin gate first. */
export function createAdminClient() {
  const client = createSupabaseServiceClient();
  if (!client) throw new Error("Supabase 서버 설정이 준비되지 않았습니다.");
  return client;
}
