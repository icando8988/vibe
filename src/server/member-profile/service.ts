/**
 * 내 정보 이름·휴대폰 런타임 배선(server-only). 로그인한 본인 세션 client만 쓴다.
 */
import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { readMyContact as readCore, saveMyContact as saveCore, type MyContact, type ProfileNotice, type RpcLike } from "./core";

const deps = { getClient: async () => (await createSupabaseServerClient()) as unknown as RpcLike | null };

/** 로그인 확인은 부르는 쪽(page, action)이 getViewer로 먼저 한다. DB도 auth.uid()로 다시 막는다. */
export function readMyContact(): Promise<MyContact> {
  return readCore(deps);
}
/** 로그인 이메일과 확인 대기 중인 새 주소(Supabase new_email). 세션 사용자 것만. */
export async function readMyEmailState(): Promise<{ status: "ok"; email: string; pendingEmail: string | null } | { status: "error" }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
    const email = data.user?.email;
    if (!email) return { status: "error" };
    const pending = (data.user as { new_email?: unknown } | null)?.new_email;
    return { status: "ok", email, pendingEmail: typeof pending === "string" && pending !== "" ? pending : null };
  } catch {
    return { status: "error" };
  }
}
export function saveMyContact(form: { get(name: string): unknown }): Promise<ProfileNotice> {
  return saveCore(deps, form);
}
export { formatPhone, PROFILE_NOTICES, type MyContact, type ProfileNotice } from "./core";
