/**
 * 운영자 API 키 저장소 런타임 연결(server-only). 서버 env는 이 파일에서만 읽어 core에 넘긴다.
 * 계약: BE-API-KEY-REGISTRY-CONTRACT-20261203-CC-BACKEND-01.md
 */
import "server-only";
import { requireDistributionActor } from "../actor";
import { getServiceRpcClient } from "../blog/service";
import { loadKeyring } from "../connections/crypto";
import {
  deleteApiKey as deleteCore,
  effectiveEnv as effectiveEnvCore,
  listApiKeyStatus as listCore,
  saveApiKey as saveCore,
  type ApiKeyDeps,
  type ApiKeyListResult,
  type ApiKeyWriteNotice,
} from "./core";

export type { ApiKeyListResult, ApiKeyStatusDto, ApiKeyProvider, ApiKeyWriteNotice } from "./core";
export { API_KEY_PROVIDERS, API_KEY_SPECS } from "./core";

function deps(): ApiKeyDeps {
  return {
    resolveActor: requireDistributionActor,
    getClient: getServiceRpcClient,
    getKeyring: () => loadKeyring(process.env),
    env: process.env,
  };
}

export function listApiKeyStatus(): Promise<ApiKeyListResult> {
  return listCore(deps());
}

export function saveApiKey(provider: unknown, value: unknown): Promise<ApiKeyWriteNotice> {
  return saveCore(deps(), provider, value);
}

export function deleteApiKey(provider: unknown, confirm: unknown): Promise<ApiKeyWriteNotice> {
  return deleteCore(deps(), provider, confirm);
}

/** 서버 내부 전용: 등록 키를 덮은 설정 값 묶음. 로그·응답에 싣지 말 것. */
export function serverEffectiveEnv(): Promise<Readonly<Record<string, string | undefined>>> {
  return effectiveEnvCore(deps());
}
