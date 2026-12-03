/**
 * 게시 스위치 읽기(화면용) — 전용 화면 /admin/distribution/controls와 배포 관리 홈 '운영 현황' 한 줄이 같이 쓴다(D2-d).
 * 승인된 관리자만(DB distribution_get_live_controls가 assert_admin_actor로 최종 판단). 실패하면 값을 짐작하지 않고 상태 코드만 돌려준다.
 */
import { requireDistributionActor } from "./actor";
import { getServiceRpcClient } from "./blog/service";
import { getLiveControls, type LiveControl } from "./runtime-controls";
import type { WriteOutcome } from "./write-runner";

export async function readLiveControls(): Promise<WriteOutcome<LiveControl[]>> {
  return getLiveControls({ resolveActor: requireDistributionActor, getClient: getServiceRpcClient });
}

/**
 * 홈 '운영 현황' 한 줄 요약(블로그 제외: 전체·Threads·Instagram). 실제 게시는 전체 AND 채널이 모두 켜져야 열린다.
 * 읽기 실패(null)는 '확인 불가'로 보여야 하며 '꺼짐'으로 단정하지 않는다.
 * 전체·Threads·Instagram 중 한 행이라도 없으면 상태를 짐작하지 않고 null(확인 불가)이다(Tester 관찰 O1, msg_9e2807a24333).
 * 행은 migration 시드로 생기고 삭제는 guard가 막으므로 실제로는 드물지만, 없는 행을 '꺼짐'으로 단정하지 않는다.
 */
export type LiveControlSummary = { global: boolean; threads: boolean; instagram: boolean; threadsOpen: boolean; instagramOpen: boolean };
export function summarizeLiveControls(controls: readonly LiveControl[] | null): LiveControlSummary | null {
  if (!controls) return null;
  const row = (scope: string) => controls.find((c) => c.scope === scope);
  const g = row("global");
  const t = row("threads");
  const i = row("instagram");
  if (!g || !t || !i) return null;
  const gOn = g.liveEnabled === true;
  const tOn = t.liveEnabled === true;
  const iOn = i.liveEnabled === true;
  return { global: gOn, threads: tOn, instagram: iOn, threadsOpen: gOn && tOn, instagramOpen: gOn && iOn };
}
