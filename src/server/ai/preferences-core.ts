/**
 * 글 생성 AI 선택(공급자·공급자별 모델·이미지 모델) 읽기·저장 — 순수(주입식, 시험 대상). 2026-12-04 AI 3사.
 * DB: 20261204120003_ai_content_preferences.sql(service_role 전용 함수, 관리자 확인 포함).
 * - 값은 공용 목록(src/kits/shared/ai/content-models.ts) 안에서만 저장한다. DB는 모양만 막는다.
 * - 읽기가 실패하거나 저장된 값이 목록에서 사라졌으면 공급자 기본(목록 맨 위 stable)으로 본다.
 */
import type { ActorResult } from "../distribution/actor-core";
import type { RpcClient } from "../distribution/write-runner";
import {
  CONTENT_PROVIDERS,
  DEFAULT_CONTENT_PROVIDER,
  findContentModel,
  findImageModel,
  isContentProvider,
  resolveContentModel,
  resolveImageModel,
  type ContentProvider,
} from "@/kits/shared/ai/content-models";

export const AI_PREF_RPC = Object.freeze({
  list: "distribution_list_ai_preferences",
  save: "distribution_save_ai_preference",
} as const);

export const AI_PREF_KEYS = ["content_provider", "model_openai", "model_anthropic", "model_gemini", "image_model"] as const;
export type AiPrefKey = (typeof AI_PREF_KEYS)[number];

export type AiPreferences = {
  provider: ContentProvider;
  models: Record<ContentProvider, string>;
  imageModel: string;
  /** 저장된 칸(화면에서 '저장됨' 표시용) */
  saved: AiPrefKey[];
};

export type AiPrefDeps = {
  resolveActor: () => Promise<ActorResult>;
  getClient: () => RpcClient | null;
};

const modelKey = (p: ContentProvider): AiPrefKey => `model_${p}` as AiPrefKey;

export function defaultAiPreferences(): AiPreferences {
  return fromRows([]);
}

function fromRows(rows: Array<{ key: AiPrefKey; value: string }>): AiPreferences {
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawProvider = map.get("content_provider");
  const provider = isContentProvider(rawProvider) ? rawProvider : DEFAULT_CONTENT_PROVIDER;
  const models = Object.fromEntries(CONTENT_PROVIDERS.map((p) => [p, resolveContentModel(p, map.get(modelKey(p)))])) as Record<ContentProvider, string>;
  return { provider, models, imageModel: resolveImageModel(map.get("image_model")), saved: [...map.keys()] };
}

/** 관리자 확인을 이미 마친 흐름(생성 런타임)용: actorId로 바로 읽는다. 실패하면 기본값. */
export async function loadAiPreferences(client: RpcClient | null, actorId: string): Promise<AiPreferences> {
  if (!client) return defaultAiPreferences();
  try {
    const res = await client.rpc(AI_PREF_RPC.list, { p_actor_id: actorId });
    if (res.error || !Array.isArray(res.data)) return defaultAiPreferences();
    const rows: Array<{ key: AiPrefKey; value: string }> = [];
    for (const row of res.data as Array<Record<string, unknown>>) {
      if ((AI_PREF_KEYS as readonly unknown[]).includes(row.pref_key) && typeof row.pref_value === "string") {
        rows.push({ key: row.pref_key as AiPrefKey, value: row.pref_value });
      }
    }
    return fromRows(rows);
  } catch {
    return defaultAiPreferences();
  }
}

export type AiPrefReadResult = { status: "ok"; prefs: AiPreferences; storage: "ready" | "not_ready" } | { status: "denied" };

export async function readAiPreferences(deps: AiPrefDeps): Promise<AiPrefReadResult> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  const client = deps.getClient();
  return { status: "ok", prefs: await loadAiPreferences(client, actor.actorId), storage: client ? "ready" : "not_ready" };
}

export type AiPrefNotice = "pref_saved" | "pref_invalid" | "pref_storage_not_ready" | "pref_denied" | "pref_failed";

/** 칸 이름과 값이 공용 목록에 맞는지(공급자 칸은 3사, 모델 칸은 그 공급자 목록, 이미지 칸은 나노바나나 목록). */
export function isValidAiPref(key: unknown, value: unknown): key is AiPrefKey {
  if (typeof value !== "string") return false;
  if (key === "content_provider") return isContentProvider(value);
  if (key === "image_model") return Boolean(findImageModel(value));
  for (const p of CONTENT_PROVIDERS) {
    if (key === modelKey(p)) {
      const m = findContentModel(value);
      return Boolean(m && m.provider === p && m.value === value);
    }
  }
  return false;
}

export async function saveAiPreference(deps: AiPrefDeps, key: unknown, value: unknown): Promise<AiPrefNotice> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return "pref_denied";
  if (!isValidAiPref(key, value)) return "pref_invalid";
  const client = deps.getClient();
  if (!client) return "pref_storage_not_ready";
  try {
    const res = await client.rpc(AI_PREF_RPC.save, { p_actor_id: actor.actorId, p_key: key, p_value: value });
    if (res.error) {
      const code = (res.error as { code?: unknown }).code;
      return code === "42501" ? "pref_denied" : "pref_failed";
    }
    return "pref_saved";
  } catch {
    return "pref_failed";
  }
}
