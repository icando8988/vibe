/**
 * BE-STRAVA-ADMIN 런타임 연결(server-only). 서버 env는 이 파일에서만 읽어 core에 넘긴다.
 * import 허용: src/app/admin/training/**, src/app/api/admin/strava/**, src/app/api/strava/webhook/**(시험이 경계를 본다).
 */
import "server-only";
import { requireDistributionActor } from "../distribution/actor";
import { readOperatorApiKey } from "../distribution/api-keys/service";
import { getServiceRpcClient } from "../distribution/blog/service";
import { loadKeyring } from "../distribution/connections/crypto";
import { parseSiteOrigin } from "../distribution/threads/oauth/config";
import {
  disconnect as disconnectCore,
  finishConnect as finishCore,
  handleWebhookGet,
  handleWebhookPost,
  loadAdminView as loadCore,
  processEvents,
  purgeDaily as purgeCore,
  startConnect as startCore,
  syncNow as syncNowCore,
  verifyDeauth,
  type FetchLike,
  type StravaDeps,
} from "./core";

function deps(): StravaDeps {
  return {
    resolveActor: requireDistributionActor,
    getClient: getServiceRpcClient,
    getKeyring: () => loadKeyring(process.env),
    readAppKeys: async () => {
      const [clientId, clientSecret] = await Promise.all([readOperatorApiKey("strava_client_id"), readOperatorApiKey("strava_client_secret")]);
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    },
    fetch: ((url, init) => fetch(url, { ...init, cache: "no-store" })) as FetchLike,
    siteOrigin: parseSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL),
    now: () => new Date(),
    log: (line) => console.warn(line),
  };
}

export const stravaSiteOrigin = () => parseSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL);
export const startStravaConnect = () => startCore(deps());
export const finishStravaConnect = (input: Parameters<typeof finishCore>[1]) => finishCore(deps(), input);
export const disconnectStrava = (reason: unknown) => disconnectCore(deps(), reason);
export const syncStravaNow = () => syncNowCore(deps());
export const loadStravaAdminView = () => loadCore(deps());
export const purgeStravaDaily = () => purgeCore(deps());
export const stravaWebhookGet = (params: URLSearchParams) => handleWebhookGet(deps(), params);
export const stravaWebhookPost = (rawBody: string) => handleWebhookPost(deps(), rawBody);
/** 웹훅 응답 뒤(after) 철회 확인: Strava가 토큰 갱신을 거절할 때만 지움. */
export const verifyStravaDeauth = (athleteId: string) => verifyDeauth(deps(), athleteId);
/** 웹훅 응답 뒤(after) 대기열 처리. */
export async function processStravaEvents(): Promise<void> {
  const d = deps();
  const client = d.getClient();
  if (client && d.getKeyring().status === "ok") await processEvents(d, client, 3);
}
