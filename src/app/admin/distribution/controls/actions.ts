"use server";
/**
 * 게시 스위치(D2-a 운영 스위치) 서버 액션 — D2-d 주인님 결정 '전용 화면 /admin/distribution/controls'(2026-12-01, Front msg_527f52cf75b9).
 * 화면(page.tsx·양식)은 Front 몫. 이 파일은 양식 제출을 setLiveControl(runtime-controls.ts)에 연결만 한다.
 * 입력 칸: scope(global|instagram|threads|blog), enabled("on"|"off"), expectedVersion(화면에 렌더된 값), reason(필수), confirmLiveControl=on.
 * 성공 뒤 이동: /admin/distribution/controls?notice=saved&changed=1|0 (같은 상태 재요청은 changed=0, 버전·기록 변화 없음).
 * 스위치를 켜는 것은 실제 게시를 허용하는 운영 결정이다. 이 액션의 존재가 켜기 승인을 뜻하지 않는다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireDistributionActor } from "@/server/distribution/actor";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { setLiveControl } from "@/server/distribution/runtime-controls";
import { failureState, type FormState } from "@/server/distribution/write-notice";

const deps = { resolveActor: requireDistributionActor, getClient: getServiceRpcClient };
const CONTROLS_PATH = "/admin/distribution/controls";

export async function setLiveControlAction(prev: FormState, fd: FormData): Promise<FormState> {
  const out = await setLiveControl(deps, fd);
  if (out.status === "ok") {
    revalidatePath(CONTROLS_PATH);
    revalidatePath("/admin/distribution");
    redirect(`${CONTROLS_PATH}?notice=saved&changed=${out.data.changed ? "1" : "0"}`);
  }
  return failureState(out, prev);
}
