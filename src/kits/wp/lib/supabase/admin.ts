import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";

// service role 클라이언트(사이트 공용). RLS를 우회하므로 반드시 서버 코드에서만 사용.
export function createAdminClient() {
  const client = createSupabaseServiceClient();
  if (!client) throw new Error("관리자 데이터 연결을 사용할 수 없습니다.");
  return client;
}
