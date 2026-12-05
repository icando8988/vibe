// AI 분석에 쓰는 모델 레지스트리 (docs/AI_MODEL_INTEGRATION_STANDARD.md).
// 모델 ID는 이미 운영 중인 naver-blog-agent 레지스트리(src/lib/ai/contentModels.ts)에서 쓰는 값만 옮겼다.
// Preview 모델은 이름에 표시하고 기본값으로 쓰지 않는다. 새 모델은 공식 문서를 확인한 뒤에만 추가한다.
// 2026-12-05 추가: gpt-6.2-astra·gpt-6.2-sol — OpenAI 공식 문서(developers.openai.com/api/docs/models, Flagship·모델별 페이지)에서
// 모델 ID·"Latest"·Chat Completions 지원 확인(주인님 12-05 지시). 목록 맨 위에 최신순으로 두되 기본값은 그대로(DEFAULT_MODEL).
// 공식 목록에 안 보이는 gpt-6-sol은 저장된 선택이 깨지지 않게 그대로 둔다.
// 2026-12-05 추가: gemini-4-hydrogen·gemini-4-neon — Google 공식 문서(aistudio.google.com/docs/models·whats-new-gemini-4-*)에서 Stable·generateContent 지원 확인.
// gemini-4-carbon은 generateContent 지원이 문서에 없어 넣지 않음. Gemini 기본값은 gemini-4-hydrogen(주인님 12-05 결정, DEFAULT_MODEL). 3.7 Flash는 API가 3.8로 넘김.

export type AiProvider = "gemini" | "openai" | "anthropic";

export interface AiModelOption {
  value: string;
  label: string;
  /** 안정(stable) 또는 미리보기(preview) */
  lifecycle: "stable" | "preview";
}

export interface AiEngine {
  provider: AiProvider;
  label: string;
  models: AiModelOption[];
  /** 영상을 직접 보고 요약할 수 있는지 (Gemini만 공개 YouTube 주소를 직접 입력받는다) */
  watchesVideo: boolean;
}

export const AI_ENGINES: AiEngine[] = [
  {
    provider: "gemini",
    label: "Google Gemini",
    watchesVideo: true,
    models: [
      { value: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (기본 추천 · 최신)", lifecycle: "stable" },
      { value: "gemini-4-neon", label: "Gemini 4 Neon (최신 · 유료 등급 키만)", lifecycle: "stable" },
      { value: "gemini-3.7-flash", label: "Gemini 3.7 Flash (지금은 3.8로 넘어감)", lifecycle: "stable" },
      { value: "gemini-3.8-flash", label: "Gemini 3.8 Flash", lifecycle: "stable" },
      { value: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (빠르고 저렴)", lifecycle: "stable" },
      { value: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro (Preview)", lifecycle: "preview" },
    ],
  },
  {
    provider: "openai",
    label: "OpenAI GPT",
    watchesVideo: false,
    models: [
      { value: "gpt-6.2-astra", label: "GPT-6.2 Astra (최상위)", lifecycle: "stable" },
      { value: "gpt-6.2-sol", label: "GPT-6.2 Sol (일상용)", lifecycle: "stable" },
      { value: "gpt-4.1", label: "GPT-4.1 (기본 추천)", lifecycle: "stable" },
      { value: "gpt-6-luna", label: "GPT-6 Luna (가성비)", lifecycle: "stable" },
      { value: "gpt-6-sol", label: "GPT-6 Sol (균형형)", lifecycle: "stable" },
      { value: "gpt-4o-mini", label: "GPT-4o mini (빠르고 저렴)", lifecycle: "stable" },
    ],
  },
  {
    provider: "anthropic",
    label: "Anthropic Claude",
    watchesVideo: false,
    models: [
      { value: "claude-sonnet-5", label: "Claude Sonnet 5 (기본 추천)", lifecycle: "stable" },
      { value: "claude-opus-5", label: "Claude Opus 5 (고급형)", lifecycle: "stable" },
      { value: "claude-haiku-4-5", label: "Claude Haiku 4.5 (빠르고 저렴)", lifecycle: "stable" },
    ],
  },
];

export function findEngine(provider: string): AiEngine | undefined {
  return AI_ENGINES.find((e) => e.provider === provider);
}

export function isKnownModel(provider: string, model: string): boolean {
  return !!findEngine(provider)?.models.some((m) => m.value === model);
}

/** 공급자를 바꿀 때 고르는 모델("기본 추천"). 목록 순서(최신순)와 따로 둔다 — 새 모델을 맨 위에 넣어도 기본값은 바뀌지 않는다. */
const DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: "gemini-4-hydrogen",
  openai: "gpt-4.1",
  anthropic: "claude-sonnet-5",
};

export function defaultModel(provider: AiProvider): string {
  const engine = findEngine(provider);
  const preferred = DEFAULT_MODEL[provider];
  if (engine?.models.some((m) => m.value === preferred && m.lifecycle === "stable")) return preferred;
  return (engine?.models.find((m) => m.lifecycle === "stable") ?? engine?.models[0])?.value ?? "";
}
