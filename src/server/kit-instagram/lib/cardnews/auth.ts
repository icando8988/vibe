import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/server/kit-instagram/lib/cardnews/supabase/server";

export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // 이식: 사이트 로그인(/login)에는 돌아갈 주소 매개변수와 x-pathname 머리글이 없어 로그인 화면으로만 보낸다.
    redirect("/login");
  }

  return user;
}

export async function getUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ?? null;
}
