/**
 * 초안 생성 설정(서버 전용 env 이름). DRAFT-GEN-001 → 2026-12-04 AI 3사(OpenAI·Anthropic·Gemini).
 * 값을 읽는 곳은 호출자(서버 런타임)다. 이 함수는 넘겨받은 레코드만 판정하고 키를 SecretToken으로 감싼다.
 * 기본 닫힘: 스위치가 정확히 "true"가 아니거나 고른 공급자의 키가 없으면 not_configured(공급자 호출 0).
 *
 * env 이름(문서화된 서버 전용 — NEXT_PUBLIC_ 아님):
 *   DISTRIBUTION_AI_GENERATION_ENABLED = "true"   유료 호출 허용 스위치(공급자 공통)
 *   DISTRIBUTION_OPENAI_API_KEY / DISTRIBUTION_ANTHROPIC_API_KEY / DISTRIBUTION_GEMINI_API_KEY  공급자별 키(운영자 키 저장소가 덮음)
 *   DISTRIBUTION_AI_MODEL              = 모델명    선택. OpenAI이고 화면에서 고른 모델이 없을 때만 쓴다.
 * 모델: 고른 모델(공용 목록 안이어야 함) → (OpenAI만) DISTRIBUTION_AI_MODEL → OpenAI는 기존 운영 기본 gpt-4o-mini, 그 밖은 공급자 기본.
 */
import { API_KEY_SPECS } from "../api-keys/core";
import { SecretToken } from "../connections/crypto";
import {
  CONTENT_PROVIDER_KEY,
  DEFAULT_CONTENT_PROVIDER,
  findContentModel,
  getDefaultContentModel,
  isContentProvider,
  type ContentProvider,
} from "@/kits/shared/ai/content-models";
import type { GenerationConfigMissing } from "./types";

export const GENERATION_ENV = Object.freeze({
  enabled: "DISTRIBUTION_AI_GENERATION_ENABLED",
  apiKey: "DISTRIBUTION_OPENAI_API_KEY",
  model: "DISTRIBUTION_AI_MODEL",
} as const);

/**
 * 아무 모델도 저장·요청하지 않았을 때 OpenAI 운영 기본(기존 값 유지). 목록 맨 위 기본은 화면에서 미리 골라 두고,
 * 관리자가 저장해야 운영에 쓰인다 — 저장 없이 비싼 최신 모델로 바뀌어 비용이 달라지지 않게.
 * Anthropic·Gemini는 기존 운영값이 없으므로 공급자 기본(목록 맨 위 stable).
 */
export const DEFAULT_GENERATION_MODEL = "gpt-4o-mini";
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const KEY_RE = /^[\x21-\x7e]{20,512}$/;

export type GenerationChoice = { provider?: unknown; model?: unknown };
export type GenerationConfig = { provider: ContentProvider; model: string; apiKey: SecretToken };
export type GenerationConfigResult = { status: "ok"; config: GenerationConfig } | { status: "not_configured"; missing: GenerationConfigMissing[] };

export function generationKeyEnvName(provider: ContentProvider): string {
  return API_KEY_SPECS[CONTENT_PROVIDER_KEY[provider]].envName;
}

export function loadGenerationConfig(env: Readonly<Record<string, string | undefined>>, choice: GenerationChoice = {}): GenerationConfigResult {
  const missing: GenerationConfigMissing[] = [];
  if (env[GENERATION_ENV.enabled] !== "true") missing.push("enabled_flag");
  const provider: ContentProvider | null =
    choice.provider === undefined || choice.provider === null || choice.provider === "" ? DEFAULT_CONTENT_PROVIDER : isContentProvider(choice.provider) ? choice.provider : null;
  if (!provider) {
    missing.push("model");
    return { status: "not_configured", missing };
  }
  const key = env[generationKeyEnvName(provider)];
  if (typeof key !== "string" || !KEY_RE.test(key)) missing.push("api_key");

  let model: string | null;
  if (choice.model !== undefined && choice.model !== null && choice.model !== "") {
    const found = findContentModel(choice.model);
    model = found && found.provider === provider ? found.value : null;
  } else if (provider === "openai" && env[GENERATION_ENV.model]) {
    const raw = env[GENERATION_ENV.model] as string;
    model = MODEL_RE.test(raw) ? raw : null;
  } else {
    model = provider === "openai" ? DEFAULT_GENERATION_MODEL : getDefaultContentModel(provider);
  }
  if (!model) missing.push("model");
  if (missing.length || !model) return { status: "not_configured", missing };
  return { status: "ok", config: { provider, model, apiKey: new SecretToken(key as string) } };
}

/**
 * 요청 선택과 저장된 선택을 합친다. 요청에 공급자가 있으면 그 공급자, 없으면 저장된 공급자.
 * 모델은 요청 모델 → 그 공급자에 저장된 모델(저장된 칸일 때만) → 없음(loadGenerationConfig가 env·기본으로 정함).
 */
export function resolveGenerationChoice(
  saved: { provider: ContentProvider; models: Record<ContentProvider, string>; saved: readonly string[] },
  choice: GenerationChoice,
): GenerationChoice {
  if (choice.provider !== undefined && !isContentProvider(choice.provider)) return choice;
  const provider = (choice.provider as ContentProvider | undefined) ?? saved.provider;
  if (choice.model !== undefined) return { provider, model: choice.model };
  return { provider, model: saved.saved.includes(`model_${provider}`) ? saved.models[provider] : undefined };
}
