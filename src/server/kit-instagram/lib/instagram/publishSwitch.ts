import "server-only";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { parseLiveControls, RUNTIME_CONTROL_RPC } from "@/server/distribution/runtime-controls";

// 인스타 키트 v1.11 이식: 운영 게시 스위치(distribution_runtime_controls) — Instagram 실제 게시(Graph API 컨테이너 생성·게시)는
// global과 instagram 스위치가 모두 켜져 있을 때만 시작한다(배정서 2항, 기본 꺼짐). 블로그 키트 publishSwitch.ts와 같은 방식.
// 스위치 표는 서버 키로도 직접 읽지 않고 distribution_get_live_controls(p_actor_id)만 부른다(관리자 여부는 DB가 판단).
// 읽기 실패·관리자 아님·행 없음·모양 틀림은 모두 닫힘(fail closed).
export const INSTAGRAM_PUBLISH_OFF_MESSAGE = "운영 게시 스위치가 꺼져 있어 Instagram에 게시하지 않았습니다. 관리자 게시 스위치 화면(/admin/distribution/controls)에서 전체 게시와 Instagram을 확인해 주세요.";

export async function isInstagramPublishOpen(actorId: string): Promise<boolean> {
  if (!actorId) return false;
  try {
    const client = getServiceRpcClient();
    if (!client) return false;
    const { data, error } = await client.rpc(RUNTIME_CONTROL_RPC.get, { p_actor_id: actorId });
    if (error) return false;
    const controls = parseLiveControls(data);
    if (!controls) return false;
    const on = (scope: string) => controls.some((c) => c.scope === scope && c.liveEnabled === true);
    return on("global") && on("instagram");
  } catch {
    return false;
  }
}

/** 닫혀 있으면 게시를 멈추는 오류를 던진다(부르는 쪽은 원본처럼 실패로 기록). */
export async function assertInstagramPublishOpen(actorId: string): Promise<void> {
  if (!(await isInstagramPublishOpen(actorId))) throw new Error(INSTAGRAM_PUBLISH_OFF_MESSAGE);
}
