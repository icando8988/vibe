/**
 * 글 생성(본문) 모델과 이미지 모델 목록 — 화면·서버 공용 상수(비밀값 없음).
 * 원본: BUYLIFE 블로그 키트 v1.07 utils/ai/contentModels.ts(압축 fdb73b426e58). 세 키트와 콘텐츠 배포 글 생성이 함께 쓴다(2026-12-04 공용화).
 *
 * 근거(원본 주석 그대로): 2026-10-01 각 공급사 모델 목록 API(OpenAI /v1/models, Anthropic /v1/models, Gemini models.list)로
 * 아래 ID가 실제로 존재하는지 확인했다. 모델을 추가할 때도 같은 방식으로 먼저 확인할 것(모델 ID 추측 금지).
 * 2026-12-05 추가: gpt-6.2-astra·gpt-6.2-sol — OpenAI 공식 문서 developers.openai.com/api/docs/models(Flagship)와 모델별 페이지에서
 * 모델 ID·"Latest" 표시·Chat Completions와 Responses 지원을 확인했다(주인님 12-05 지시). 그때 공식 목록에 gpt-6.1-sol·gpt-6-astra는
 * 보이지 않았지만(gpt-6.1-terra는 있음) 저장된 선택이 깨지지 않게 그대로 둔다.
 * 2026-12-05 추가: gemini-4-hydrogen·gemini-4-neon — Google 공식 문서 aistudio.google.com/docs/models·latest-model·deprecations와
 * whats-new-gemini-4-hydrogen("across both GenerateContent and the Interactions API")·whats-new-gemini-4-neon(같은 문구, 유료 등급만)에서
 * 모델 ID·Stable·generateContent 지원을 확인했다(실호출 없음). gemini-4-carbon은 Stable이지만 generateContent 지원이 문서에 없어 넣지 않았고,
 * gemini-4-argon은 12-15 폐기(carbon으로 넘어감)라 넣지 않았다. Gemini 4는 temperature를 범위 안이면 무시하고 thinking "minimal"은 거절한다
 * (사이트 호출은 thinkingConfig를 보내지 않고 temperature는 0~1 범위). gemini-3.7-flash·3.5-flash는 AI Studio 목록에서 빠지고 API가 3.8·3.6으로
 * 넘기지만 주인님 12-05 결정("공식에 없는 모델 그대로")대로 남기고 용도에 안내만 붙인다. Gemini 기본값은 gemini-4-hydrogen(주인님 12-05 결정, DEFAULT_CONTENT_MODEL_BY_PROVIDER) — 저장된 회원 선택은 그대로.
 * Preview는 표시만 하고 기본값으로 쓰지 않는다. 설명에는 용도만 적고 가격·속도·성능을 단정하지 않는다.
 *
 * 공용화에서 더한 것: rank(공급자 안 출시 최신 = 1). 같은 계열 안 판 번호 기준이다. 목록은 rank 순으로 보이고,
 * 공급자 기본값은 rank가 가장 작은 stable 모델이다(주인님 12-04 "최신 모델순"). 목록을 고치면 확인 날짜도 고친다.
 */
export const CONTENT_MODELS_VERIFIED_AT = "2026-12-05";

export const CONTENT_PROVIDERS = ["openai", "anthropic", "gemini"] as const;
export type ContentProvider = (typeof CONTENT_PROVIDERS)[number];

export const CONTENT_PROVIDER_LABELS: Record<ContentProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  gemini: "Google Gemini",
};

/** 공급자별 키 저장소 provider 이름(src/server/distribution/api-keys). */
export const CONTENT_PROVIDER_KEY: Record<ContentProvider, "openai_api_key" | "anthropic_api_key" | "gemini_api_key"> = {
  openai: "openai_api_key",
  anthropic: "anthropic_api_key",
  gemini: "gemini_api_key",
};

export type ModelLifecycle = "stable" | "preview";
export type ModelEndpoint = "chat-completions" | "responses" | "messages" | "generate-content";

export type ContentModelOption = {
  provider: ContentProvider;
  value: string;
  /** 화면 제목에 쓰는 모델 이름 */
  name: string;
  /** 선택 목록에 붙는 용도 설명 */
  purpose: string;
  category: "reasoning" | "text";
  lifecycle: ModelLifecycle;
  endpoint: ModelEndpoint;
  /** 공급자 안 출시 최신 순번(1 = 가장 최신) */
  rank: number;
};

const OPTIONS: ContentModelOption[] = [
  // OpenAI — GPT-6 계열은 Chat Completions에서 거절되면 Responses API로 다시 보낸다(src/server/ai/content-json.ts).
  { provider: "openai", value: "gpt-6.2-astra", name: "GPT-6.2 Astra", purpose: "추론형 · 최상위 품질이 필요한 글", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 1 },
  { provider: "openai", value: "gpt-6.2-sol", name: "GPT-6.2 Sol", purpose: "추론형 · 일반 작업", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 2 },
  { provider: "openai", value: "gpt-6.1-sol", name: "GPT-6.1 Sol", purpose: "추론형 · 복잡한 주제", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 3 },
  { provider: "openai", value: "gpt-6-astra", name: "GPT-6 Astra", purpose: "추론형 · 최상위 품질이 필요한 글", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 4 },
  { provider: "openai", value: "gpt-6-luna", name: "GPT-6 Luna", purpose: "추론형 · 가벼운 작업", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 5 },
  { provider: "openai", value: "gpt-5.6-sol", name: "GPT-5.6 Sol", purpose: "추론형 · 복잡한 주제", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 6 },
  { provider: "openai", value: "gpt-5.6-terra", name: "GPT-5.6 Terra", purpose: "추론형 · 일반 장문", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 7 },
  { provider: "openai", value: "gpt-5.6-luna", name: "GPT-5.6 Luna", purpose: "추론형 · 가벼운 작업", category: "reasoning", lifecycle: "stable", endpoint: "chat-completions", rank: 8 },
  { provider: "openai", value: "gpt-4.1", name: "GPT-4.1", purpose: "긴 지시사항을 따르는 블로그 원문", category: "text", lifecycle: "stable", endpoint: "chat-completions", rank: 9 },
  { provider: "openai", value: "gpt-4o", name: "GPT-4o", purpose: "일반 블로그 글", category: "text", lifecycle: "stable", endpoint: "chat-completions", rank: 10 },
  { provider: "openai", value: "gpt-4o-mini", name: "GPT-4o mini", purpose: "짧은 글·가벼운 작업", category: "text", lifecycle: "stable", endpoint: "chat-completions", rank: 11 },

  // Anthropic Claude — Haiku 4.5는 모델 목록에 날짜가 붙은 정확한 ID로만 나와서 그 ID를 쓴다.
  { provider: "anthropic", value: "claude-fable-5", name: "Claude Fable 5", purpose: "최상위 품질이 필요한 장문", category: "reasoning", lifecycle: "stable", endpoint: "messages", rank: 1 },
  { provider: "anthropic", value: "claude-opus-5", name: "Claude Opus 5", purpose: "복잡한 맥락의 장문", category: "reasoning", lifecycle: "stable", endpoint: "messages", rank: 2 },
  { provider: "anthropic", value: "claude-sonnet-5", name: "Claude Sonnet 5", purpose: "자연스러운 장문", category: "text", lifecycle: "stable", endpoint: "messages", rank: 3 },
  { provider: "anthropic", value: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5", purpose: "짧은 글·가벼운 작업", category: "text", lifecycle: "stable", endpoint: "messages", rank: 4 },

  // Google Gemini
  { provider: "gemini", value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", purpose: "추론형 · 일반 작업(Google 권장 시작 모델)", category: "reasoning", lifecycle: "stable", endpoint: "generate-content", rank: 1 },
  { provider: "gemini", value: "gemini-4-neon", name: "Gemini 4 Neon", purpose: "추론형 · 빠른 최상위 품질 · 유료 등급 키만", category: "reasoning", lifecycle: "stable", endpoint: "generate-content", rank: 2 },
  { provider: "gemini", value: "gemini-3.8-flash", name: "Gemini 3.8 Flash", purpose: "일반 블로그 글 · 최신 Flash", category: "text", lifecycle: "stable", endpoint: "generate-content", rank: 3 },
  { provider: "gemini", value: "gemini-3.7-flash", name: "Gemini 3.7 Flash", purpose: "일반 블로그 글 · 지금은 3.8 Flash로 넘어감", category: "text", lifecycle: "stable", endpoint: "generate-content", rank: 4 },
  { provider: "gemini", value: "gemini-3.6-flash", name: "Gemini 3.6 Flash", purpose: "일반 블로그 글", category: "text", lifecycle: "stable", endpoint: "generate-content", rank: 5 },
  { provider: "gemini", value: "gemini-3.5-flash", name: "Gemini 3.5 Flash", purpose: "일반 블로그 글 · 지금은 3.6 Flash로 넘어감", category: "text", lifecycle: "stable", endpoint: "generate-content", rank: 6 },
  { provider: "gemini", value: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", purpose: "짧은 글·가벼운 작업", category: "text", lifecycle: "stable", endpoint: "generate-content", rank: 7 },
  { provider: "gemini", value: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview", purpose: "분석형 장문 · 미리보기 모델", category: "reasoning", lifecycle: "preview", endpoint: "generate-content", rank: 8 },
];

/** 공급자 순서(openai·anthropic·gemini) 안에서 rank 오름차순으로 고정한 목록. */
export const CONTENT_MODEL_OPTIONS: readonly ContentModelOption[] = Object.freeze(
  [...OPTIONS].sort((a, b) => CONTENT_PROVIDERS.indexOf(a.provider) - CONTENT_PROVIDERS.indexOf(b.provider) || a.rank - b.rank),
);

/** 선택 목록에 보이는 문구: "모델 이름 · 용도" */
export function contentModelLabel(model: ContentModelOption): string {
  return `${model.name} · ${model.purpose}`;
}

/** 사이트 콘텐츠 배포의 기존 공급자가 OpenAI라 처음 기본은 OpenAI(원본 키트 AIMaster 운영 기본과 같음). */
export const DEFAULT_CONTENT_PROVIDER: ContentProvider = "openai";

export function isContentProvider(value: unknown): value is ContentProvider {
  return CONTENT_PROVIDERS.some((provider) => provider === value);
}

export function getContentModels(provider: ContentProvider): ContentModelOption[] {
  return CONTENT_MODEL_OPTIONS.filter((model) => model.provider === provider);
}

/** 목록 순서와 따로 정한 공급자 기본값(2026-12-05 주인님 결정: Gemini 기본 = gemini-4-hydrogen, generateContent 지원 문서 확인). */
const DEFAULT_CONTENT_MODEL_BY_PROVIDER: Partial<Record<ContentProvider, string>> = {
  gemini: "gemini-4-hydrogen",
};

/** 공급자 기본 모델 = 위 고정값(목록에 stable로 있을 때), 없으면 가장 최신(rank 최소) stable. Preview는 기본값이 되지 않는다. */
export function getDefaultContentModel(provider: ContentProvider): string {
  const models = getContentModels(provider);
  const pinned = DEFAULT_CONTENT_MODEL_BY_PROVIDER[provider];
  if (pinned && models.some((m) => m.value === pinned && m.lifecycle === "stable")) return pinned;
  const first = models.find((m) => m.lifecycle === "stable");
  if (!first) throw new Error(`no stable model for ${provider}`);
  return first.value;
}

// 종료·자동 연결되는 모델(원본 2026-11-03): 저장된 옛 이름을 공식 대체 모델로 바꿔 호출한다.
const RETIRED_CONTENT_MODEL: Record<string, string> = {
  "gpt-5": "gpt-5.6-sol",
  "gemini-2.5-flash": "gemini-3.8-flash",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.5-flash-lite": "gemini-3.5-flash-lite",
};

function currentContentModelValue(value: unknown): unknown {
  return typeof value === "string" ? RETIRED_CONTENT_MODEL[value] ?? value : value;
}

export function findContentModel(value: unknown): ContentModelOption | undefined {
  const current = currentContentModelValue(value);
  return CONTENT_MODEL_OPTIONS.find((model) => model.value === current);
}

/** 그 공급자 목록에 있으면 그대로(옛 이름은 대체), 아니면 공급자 기본 모델. */
export function resolveContentModel(provider: ContentProvider, value: unknown): string {
  const current = currentContentModelValue(value);
  return getContentModels(provider).some((model) => model.value === current) ? String(current) : getDefaultContentModel(provider);
}

// 이미지 생성은 Google Gemini(나노바나나)만 지원한다. 값은 nano-banana-config.ts의 키와 같다.
export const IMAGE_PROVIDER_LABEL = "Google Gemini (나노바나나)";

export type ImageModelOption = {
  value: string;
  name: string;
  purpose: string;
  category: "image";
  lifecycle: ModelLifecycle;
  endpoint: "generate-content";
};

// 해상도 낮은 순서(원본 2026-10-01 주인님 지시: 1K를 2K 위로). 기본값은 NanoBanana 2 · 2K.
export const IMAGE_MODEL_OPTIONS: readonly ImageModelOption[] = Object.freeze([
  { value: "nanobanana", name: "NanoBanana Standard · 1K", purpose: "빠른 확인용", category: "image", lifecycle: "stable", endpoint: "generate-content" },
  { value: "nanobanana-2-2k", name: "NanoBanana 2 · 2K", purpose: "고화질 (기본·추천)", category: "image", lifecycle: "stable", endpoint: "generate-content" },
  { value: "nanobanana-2-4k", name: "NanoBanana 2 · 4K", purpose: "초고화질", category: "image", lifecycle: "stable", endpoint: "generate-content" },
  { value: "nanobanana-pro", name: "NanoBanana Pro · 4K", purpose: "최고 품질", category: "image", lifecycle: "stable", endpoint: "generate-content" },
] as ImageModelOption[]);

export function imageModelLabel(model: ImageModelOption): string {
  return `${model.name} · ${model.purpose}`;
}

export const DEFAULT_IMAGE_MODEL = "nanobanana-2-2k";

export function findImageModel(value: unknown): ImageModelOption | undefined {
  return IMAGE_MODEL_OPTIONS.find((model) => model.value === value);
}

export function resolveImageModel(value: unknown): string {
  return IMAGE_MODEL_OPTIONS.some((model) => model.value === value) ? String(value) : DEFAULT_IMAGE_MODEL;
}
