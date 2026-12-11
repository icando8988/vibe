/**
 * 발행 허브 서버 배선(server-only). actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자(admin + approved)여야 한다. DB 함수도 다시 확인한다.
 * 키링은 기존 키 저장소와 같은 DISTRIBUTION_TOKEN_KEY. 부를 때마다 읽는다.
 */
import "server-only";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import * as core from "./core";
import { KIT_IMAGE_BUCKETS } from "./common-source";
import * as source from "./source-api";
import { buildCommonSourceStorage, type BucketApi } from "./source-storage";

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
export const getTistoryHandoff = (input: Args<typeof core.getTistoryHandoff>) => core.getTistoryHandoff(publishHubDeps, input);
export const listTistoryQueue = (input: Args<typeof core.listTistoryQueue>) => core.listTistoryQueue(publishHubDeps, input);
export const markTistoryHandoffCopied = (input: Args<typeof core.markTistoryHandoffCopied>) => core.markTistoryHandoffCopied(publishHubDeps, input);
export const saveSettings = (input: Args<typeof core.saveSettings>) => core.saveSettings(publishHubDeps, input);
export const saveWordpressPassword = (input: Args<typeof core.saveWordpressPassword>) => core.saveWordpressPassword(publishHubDeps, input);
export const deleteWordpressPassword = (input: Args<typeof core.deleteWordpressPassword>) => core.deleteWordpressPassword(publishHubDeps, input);
export const getHubSwitches = (input: Args<typeof core.getHubSwitches>) => core.getHubSwitches(publishHubDeps, input);
export const setHubSwitch = (input: Args<typeof core.setHubSwitch>) => core.setHubSwitch(publishHubDeps, input);

export { suggestPreview, RESOLVE_ACTIONS, HUB_SWITCH_SCOPES } from "./core";
export type { HubItem, HubTarget, HubListRow, HubSettings, HubSwitch, HubOutcome, HubErrorCode, ResolveAction, HubPlatform, HubPreview, HubBlock } from "./core";
export type { TistoryHandoff, TistoryQueueCursor, TistoryQueueEntry, TistoryQueuePage } from "./core";
export { HUB_PLATFORMS, overallStatus, type HubOverall } from "./transform";

// ---------------------------------------------------------------- 공통 원문(관리자 화면이 부름). 결과·오류 규칙은 source-api.ts 머리말.
const commonSourceStorage = () => {
  const db = createSupabaseServiceClient();
  if (!db) return null;
  return buildCommonSourceStorage({
    getClient: publishHubDeps.getClient,
    // 공개 주소 앞부분은 Supabase가 만든 주소에서 얻는다(환경 변수 이름을 여기서 다시 읽지 않음)
    origin: () => db.storage.from(KIT_IMAGE_BUCKETS.threads).getPublicUrl("probe").data.publicUrl.split("/storage/v1/object/public/")[0] ?? null,
    bucket: (name) => db.storage.from(name) as unknown as BucketApi,
  });
};
export const sourceApiDeps: source.SourceApiDeps = { getClient: publishHubDeps.getClient, storage: commonSourceStorage };
type SArgs<F> = F extends (d: never, input: infer I) => unknown ? I : never;
export const saveSource = (input: SArgs<typeof source.saveSource>) => source.saveSource(sourceApiDeps, input);
export const listSources = (input: SArgs<typeof source.listSources>) => source.listSources(sourceApiDeps, input);
export const getSource = (input: SArgs<typeof source.getSource>) => source.getSource(sourceApiDeps, input);
export const createTargetFromSource = (input: SArgs<typeof source.createTargetFromSource>) => source.createTargetFromSource(sourceApiDeps, input);
export const refreshTarget = (input: SArgs<typeof source.refreshTarget>) => source.refreshTarget(sourceApiDeps, input);
export const listTargetRevisions = (input: SArgs<typeof source.listTargetRevisions>) => source.listTargetRevisions(sourceApiDeps, input);
export const restoreTargetRevision = (input: SArgs<typeof source.restoreTargetRevision>) => source.restoreTargetRevision(sourceApiDeps, input);
export const getKitLink = (input: SArgs<typeof source.getKitLink>) => source.getKitLink(sourceApiDeps, input);
export const captureKitPost = (input: SArgs<typeof source.captureKitPost>) => source.captureKitPost(sourceApiDeps, input);
export const createKitPost = (input: SArgs<typeof source.createKitPost>) => source.createKitPost(sourceApiDeps, input);
