/**
 * 계정별 API 키·채널 연결 런타임 연결(server-only). 서버 env는 이 파일에서만 읽어 core에 넘긴다.
 * 키 fallback: 내 계정 키가 없으면 운영자 공용 키 저장소(readOperatorApiKey) — 지금까지의 동작을 그대로 지킨다.
 */
import "server-only";
import { requireDistributionActor } from "../distribution/actor";
import { getServiceRpcClient } from "../distribution/blog/service";
import { loadKeyring } from "../distribution/connections/crypto";
import { readOperatorApiKey, API_KEY_PROVIDERS, type ApiKeyProvider } from "../distribution/api-keys/service";
import * as core from "./core";

export type { MemberApiKeyProvider, MemberApiKeyStatus, MemberChannel, MemberChannelAccount, SaveAccountInput } from "./core";
export { MEMBER_API_KEY_PROVIDERS, MEMBER_CHANNELS, isMemberApiKeyProvider, isMemberChannel } from "./core";

function deps(): core.MemberChannelDeps {
  return {
    resolveActor: requireDistributionActor,
    getClient: getServiceRpcClient,
    getKeyring: () => loadKeyring(process.env),
    fallbackKey: async (p) => ((API_KEY_PROVIDERS as readonly string[]).includes(p) ? readOperatorApiKey(p as ApiKeyProvider) : null),
  };
}

export const saveMemberApiKey = (provider: unknown, value: unknown) => core.saveMemberApiKey(deps(), provider, value);
export const deleteMemberApiKey = (provider: unknown) => core.deleteMemberApiKey(deps(), provider);
export const listMemberApiKeys = () => core.listMemberApiKeys(deps());
/** 서버 내부 전용(값을 싣지 말 것). */
export const readMemberApiKey = (ownerId: string, provider: core.MemberApiKeyProvider) => core.readMemberApiKey(deps(), ownerId, provider);
/**
 * Meta·Threads 앱 자격 키는 공용 전용: 공용 Threads·인스타 OAuth(연결 시작·콜백·서명 확인)가 공용 저장소·서버 설정만 읽으므로,
 * 키트 화면이 이 값을 내 계정에 따로 두면 연결이 엇갈린다. 구글 앱 키(블로거)는 연결 흐름 전체가 내 계정 키를 써서 계정별.
 */
const OPERATOR_ONLY_APP_KEYS: ReadonlySet<string> = new Set([
  "threads_app_id", "threads_app_secret", "facebook_app_id", "facebook_app_secret", "instagram_unified_config_id",
]);
/** 키트 화면 저장·읽기에서 "내 계정 키 먼저"를 쓰는 키인지(AI·사진·유튜브·구글 앱 키). */
export function isMemberFirstKey(provider: string): provider is core.MemberApiKeyProvider {
  return core.isMemberApiKeyProvider(provider) && !OPERATOR_ONLY_APP_KEYS.has(provider);
}
/**
 * 키트 공용 읽기(서버 내부 전용, 값을 싣지 말 것): 회원 번호가 있고 계정별 키 종류면 내 계정 키 → 없으면 공용 키,
 * 아니면(cron-job.org·Strava·Meta 앱 자격 키 등 공용 전용 키) 공용 키만. 한 번 등록한 키를 모든 채널 프로그램이 같이 쓴다.
 */
export async function readKeyForOwner(ownerId: string | null | undefined, provider: ApiKeyProvider): Promise<string | null> {
  if (ownerId && isMemberFirstKey(provider)) return core.readMemberApiKey(deps(), ownerId, provider);
  return readOperatorApiKey(provider);
}

export const saveMyChannelAccount = (input: core.SaveAccountInput) => core.saveMyChannelAccount(deps(), input);
export const saveChannelAccountFor = (ownerId: string, input: core.SaveAccountInput) => core.saveChannelAccountFor(deps(), ownerId, input);
export const listChannelAccounts = (channel?: core.MemberChannel | null, ownerId?: string) => core.listChannelAccounts(deps(), channel, ownerId);
/** 서버 내부 전용(값을 싣지 말 것). */
export const readChannelSecret = (ownerId: string, accountId: string) => core.readChannelSecret(deps(), ownerId, accountId);
export const markChannelReconnect = (ownerId: string, accountId: string, reason: string) => core.markChannelReconnect(deps(), ownerId, accountId, reason);
export const updateMyChannelAccount = (accountId: unknown, patch: Parameters<typeof core.updateMyChannelAccount>[2]) => core.updateMyChannelAccount(deps(), accountId, patch);
export const deleteMyChannelAccount = (accountId: unknown) => core.deleteMyChannelAccount(deps(), accountId);
