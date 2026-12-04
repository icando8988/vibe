import "server-only";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/kit-instagram/lib/auth";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { requireDistributionActor } from "@/server/distribution/actor";

// 인스타 키트 v1.11 이식: 원본 AIMaster programs/subscriptions/user_program_access·핸드폰 판정 대신
// 사이트 관리자 확인(requireDistributionActor). 함수 이름·돌려주는 모양은 원본 그대로(부르는 쪽 무변경).

/** 로그인 + 사이트 관리자 확인. 로그인이 없으면 /login, 관리자가 아니면 404. */
export async function requireProgramAccess() {
  const user = await requireUser();
  const actor = await requireDistributionActor();
  if (!actor.ok || actor.actorId !== user.id) notFound();
  return user;
}

/** 원본은 usage_logs에 사용량을 남겼다. 사이트는 관리자 전용이라 사용량 제한·기록이 없다. */
export async function logProgramUsage(_params: {
  userId: string;
  action: string;
  quantity?: number;
  creditsUsed?: number;
  metadata?: Record<string, unknown>;
}) {
  return;
}

export async function getSessionUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export async function checkProgramAccessApi(): Promise<
  | { allowed: true; user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>> }
  | { allowed: false; error: string; status: number }
> {
  const user = await getSessionUser();
  if (!user) return { allowed: false, error: "로그인이 필요합니다.", status: 401 };
  const actor = await requireDistributionActor();
  if (!actor.ok || actor.actorId !== user.id) return { allowed: false, error: "관리자만 쓸 수 있습니다.", status: 403 };
  return { allowed: true, user };
}
