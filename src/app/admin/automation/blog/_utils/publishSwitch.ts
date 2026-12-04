import "server-only";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { parseLiveControls, RUNTIME_CONTROL_RPC } from "@/server/distribution/runtime-controls";

// 운영 게시 스위치(distribution_runtime_controls) — 블로그 키트의 외부 게시(크롬 확장의 네이버 입력)는
// global과 blog 스위치가 모두 켜져 있을 때만 시작한다(공통 배정서 2항, 기본 꺼짐).
// 스위치 표는 서버 키로도 직접 읽을 수 없고 distribution_get_live_controls(p_actor_id)만 부른다.
// 관리자 여부의 최종 판단은 DB가 한다. 읽기 실패·관리자 아님·행 없음은 모두 닫힘으로 본다.
export const BLOG_PUBLISH_OFF_MESSAGE = "운영 게시 스위치가 꺼져 있어 네이버 블로그 입력을 시작하지 않습니다. 관리자 화면의 게시 스위치를 확인해 주세요.";

export async function isBlogPublishOpen(actorId: string): Promise<boolean> {
  try {
    const client = getServiceRpcClient();
    if (!client) return false;
    const { data, error } = await client.rpc(RUNTIME_CONTROL_RPC.get, { p_actor_id: actorId });
    if (error) return false;
    const controls = parseLiveControls(data);
    if (!controls) return false;
    const on = (scope: string) => controls.some((c) => c.scope === scope && c.liveEnabled === true);
    return on("global") && on("blog");
  } catch {
    return false;
  }
}
