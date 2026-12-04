import "server-only";
import { notFound } from "next/navigation";
import { requireUser, getUser } from "@/server/kit-instagram/lib/cardnews/auth";
import { requireDistributionActor } from "@/server/distribution/actor";

// 인스타 키트 v1.11 이식: 원본 AIMaster 프로그램 권한(구독·등급·핸드폰) 대신 사이트 관리자 확인(requireDistributionActor).
// 함수 이름과 돌려주는 모양은 원본 그대로 둔다(부르는 쪽 코드 무변경).
export const THIS_PROGRAM_SLUG = "auto-instagram-posting";

/** 페이지/레이아웃용: 로그인 + 사이트 관리자 확인. 로그인이 없으면 /login, 관리자가 아니면 404. */
export async function requireProgramAccess() {
  const user = await requireUser();
  const actor = await requireDistributionActor();
  if (!actor.ok || actor.actorId !== user.id) notFound();
  return user;
}

/** API route용: redirect() 대신 결과 객체를 돌려준다(fetch 호출자가 JSON을 받도록). */
export async function checkProgramAccessApi(): Promise<
  | { allowed: true; user: NonNullable<Awaited<ReturnType<typeof getUser>>> }
  | { allowed: false; error: string; status: number }
> {
  const user = await getUser();
  if (!user) return { allowed: false, error: "로그인이 필요합니다.", status: 401 };
  const actor = await requireDistributionActor();
  if (!actor.ok || actor.actorId !== user.id) return { allowed: false, error: "관리자만 쓸 수 있습니다.", status: 403 };
  return { allowed: true, user };
}
