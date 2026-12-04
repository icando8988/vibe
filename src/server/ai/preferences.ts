/**
 * 글 생성 AI 선택 배선(server-only). 판정은 preferences-core.ts.
 */
import "server-only";
import { requireDistributionActor } from "../distribution/actor";
import { getServiceRpcClient } from "../distribution/blog/service";
import { loadAiPreferences as loadCore, readAiPreferences as readCore, saveAiPreference as saveCore, type AiPrefNotice, type AiPrefReadResult, type AiPreferences } from "./preferences-core";

export type { AiPreferences, AiPrefNotice, AiPrefReadResult, AiPrefKey } from "./preferences-core";

const deps = () => ({ resolveActor: requireDistributionActor, getClient: getServiceRpcClient });

export function readAiPreferences(): Promise<AiPrefReadResult> {
  return readCore(deps());
}

export function saveAiPreference(key: unknown, value: unknown): Promise<AiPrefNotice> {
  return saveCore(deps(), key, value);
}

/** 관리자 확인을 마친 서버 흐름 전용(생성 런타임·키트). */
export function loadAiPreferencesFor(actorId: string): Promise<AiPreferences> {
  return loadCore(getServiceRpcClient(), actorId);
}
