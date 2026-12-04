import "server-only";
import { requireDistributionActor } from "@/server/distribution/actor";
import { getViewer } from "@/lib/auth/viewer";

export async function requireUser() {
  const actor = await requireDistributionActor();
  if (!actor.ok) throw new Error("관리자 권한이 필요합니다.");
  const viewer = await getViewer();
  if (viewer.kind !== "member" || viewer.userId !== actor.actorId) throw new Error("관리자 인증을 확인할 수 없습니다.");
  return { id: actor.actorId, email: null as string | null };
}
