import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";

export function createAdminClient() {
  const client = createSupabaseServiceClient();
  if (!client) throw new Error("관리자 데이터 연결을 사용할 수 없습니다.");
  return client;
}
