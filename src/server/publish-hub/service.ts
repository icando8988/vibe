/**
 * 발행 허브 서버 배선(server-only). actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자(admin + approved)여야 한다. DB 함수도 다시 확인한다.
 * 키링은 기존 키 저장소와 같은 DISTRIBUTION_TOKEN_KEY. 부를 때마다 읽는다.
 */
import "server-only";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import * as core from "./core";

export const publishHubDeps: core.HubDeps = {
  getClient: () => createSupabaseServiceClient() as unknown as core.HubRpc | null,
  loadKeyring: () => loadKeyring(process.env),
};

type Args<F> = F extends (d: never, input: infer I) => unknown ? I : never;

export const saveItem = (input: Args<typeof core.saveItem>) => core.saveItem(publishHubDeps, input);
export const archiveItem = (input: Args<typeof core.archiveItem>) => core.archiveItem(publishHubDeps, input);
export const listItems = (input: Args<typeof core.listItems>) => core.listItems(publishHubDeps, input);
export const getItem = (input: Args<typeof core.getItem>) => core.getItem(publishHubDeps, input);
export const saveTarget = (input: Args<typeof core.saveTarget>) => core.saveTarget(publishHubDeps, input);
export const queuePublish = (input: Args<typeof core.queuePublish>) => core.queuePublish(publishHubDeps, input);
export const cancelTarget = (input: Args<typeof core.cancelTarget>) => core.cancelTarget(publishHubDeps, input);
export const resolveTarget = (input: Args<typeof core.resolveTarget>) => core.resolveTarget(publishHubDeps, input);
export const getSettings = (input: Args<typeof core.getSettings>) => core.getSettings(publishHubDeps, input);
export const saveSettings = (input: Args<typeof core.saveSettings>) => core.saveSettings(publishHubDeps, input);
export const saveWordpressPassword = (input: Args<typeof core.saveWordpressPassword>) => core.saveWordpressPassword(publishHubDeps, input);
export const deleteWordpressPassword = (input: Args<typeof core.deleteWordpressPassword>) => core.deleteWordpressPassword(publishHubDeps, input);
export const getHubSwitches = (input: Args<typeof core.getHubSwitches>) => core.getHubSwitches(publishHubDeps, input);
export const setHubSwitch = (input: Args<typeof core.setHubSwitch>) => core.setHubSwitch(publishHubDeps, input);

export { suggestPreview, RESOLVE_ACTIONS, HUB_SWITCH_SCOPES } from "./core";
export type { HubItem, HubTarget, HubListRow, HubSettings, HubSwitch, HubOutcome, HubErrorCode, ResolveAction, HubPlatform, HubPreview, HubBlock } from "./core";
export { HUB_PLATFORMS, overallStatus, type HubOverall } from "./transform";
