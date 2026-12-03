/**
 * 쓰레드 자동화 T1 런타임 배선(server-only). 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md.
 */
import "server-only";
import { requireDistributionActor } from "../../actor";
import { getServiceRpcClient } from "../../blog/service";
import { serverEffectiveEnv } from "../../api-keys/service";
import { listConnections } from "../../connections/service";
import { GENERATION_ENV } from "../../generation/config";
import { getTopicCandidates } from "../../topics/runtime";
import { collectTopics as collectCore, getThreadsAutomationStatus as statusCore, type CollectResult, type ThreadsAutomationStatus } from "./core";
import { fetchPublicText } from "./safe-fetch";

export function collectTopics(form: { get(name: string): unknown }): Promise<CollectResult> {
  return collectCore({ resolveActor: requireDistributionActor, getClient: getServiceRpcClient, fetchPublic: (u) => fetchPublicText(u) }, form);
}

export function getThreadsAutomationStatus(): Promise<ThreadsAutomationStatus> {
  return statusCore({
    resolveActor: requireDistributionActor,
    readEnv: serverEffectiveEnv,
    generationFlag: () => process.env[GENERATION_ENV.enabled],
    listConnections: () => listConnections({ resolveActor: requireDistributionActor, getClient: getServiceRpcClient }),
    listTopics: () => getTopicCandidates(),
  });
}

export type { CollectNotice, CollectResult, ThreadsAutomationStatus } from "./core";
