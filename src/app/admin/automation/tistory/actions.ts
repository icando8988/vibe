"use server";

import { revalidatePath } from "next/cache";
import { getViewer } from "@/lib/auth/viewer";
import { enqueueTistoryPost, saveTistoryConnection } from "@/server/publish-hub/tistory-extension";

export type TistoryConnectionState = { message: string; token?: string };

async function actorId() {
  const viewer = await getViewer();
  return viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin") ? viewer.userId : null;
}

export async function connectTistoryAction(_previous: TistoryConnectionState, data: FormData): Promise<TistoryConnectionState> {
  const actor = await actorId();
  if (!actor) return { message: "승인된 관리자만 연결할 수 있습니다." };
  const address = data.get("blog");
  if (typeof address !== "string" || address.length > 200) return { message: "티스토리 블로그 주소를 확인해 주세요." };
  const outcome = await saveTistoryConnection(actor, address);
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath("/admin/automation/tistory");
  return { message: "연결 코드를 크롬 확장에 붙여 넣으세요.", token: outcome.token };
}

export async function queueTistoryAction(targetId: string, packageHash: string): Promise<TistoryConnectionState> {
  const actor = await actorId();
  if (!actor) return { message: "승인된 관리자만 발행할 수 있습니다." };
  const outcome = await enqueueTistoryPost(actor, targetId, packageHash);
  if (!outcome.ok) return { message: outcome.message };
  revalidatePath("/admin/automation/tistory");
  return { message: "자동포스팅을 요청했습니다. 연결한 크롬 확장에서 진행 상태를 확인할 수 있습니다." };
}
