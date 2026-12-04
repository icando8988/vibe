import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { requireProgramAccess } from "../access";
import type { Database } from "@/kits/threads/types/database.types";

export async function createClient() {
  await requireProgramAccess();
  const client = createSupabaseServiceClient();
  if (!client) throw new Error("관리자 데이터 연결을 사용할 수 없습니다.");
  return client as unknown as import("@supabase/supabase-js").SupabaseClient<Database>;
}
