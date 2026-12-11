// 2026-11-26 (CC-BLOG-01, Master msg_52d17e9ab43a · S1): Perplexity Orchestrator 모델·최소 사용 등급 허용 목록.
// 근거(공식 문서, 확인 날짜 PERPLEXITY_MODELS_CHECKED): Orchestrator models 표의 Usage tier 열과 FAQ.
// 이 표는 「그 등급부터 부를 수 있다」는 기준일 뿐, 회원 조직이 실제로 부를 수 있다는 보장이 아니다
// (조직·프로젝트의 API 접근 설정이 모델을 막을 수 있음 — FAQ 403). 실제 가능 여부는 회원 키로 확인한다(S3).
// 새 모델 선택 모드에서는 목록에 없는 ID·접두사 없는 ID를 조용히 바꾸지 않고, 제공자 요청 전에 설정 오류로 알린다.
// 저장된 설정이 아예 없을 때만 지금의 Sonar 동작을 유지한다. 이 파일은 실행 시점 import가 없다(화면·서버 공용).

export const PERPLEXITY_MODELS_CHECKED = '2026-11-26'
export const PERPLEXITY_MODELS_SOURCES = [
  'https://docs.perplexity.ai/docs/orchestrator/models#access-by-usage-tier',
  'https://docs.perplexity.ai/docs/orchestrator/faq',
]

export type PerplexityTier = 0 | 1 | 2
export interface PerplexityModel {
  /** API에 그대로 넣는 전체 ID(제공사/모델). */
  id: string
  /** 이 모델을 부를 수 있는 최소 사용 등급. */
  minTier: PerplexityTier
  /** 100만 토큰당 USD(입력/출력), 공식 표 그대로. */
  price: string
}

const m = (id: string, minTier: PerplexityTier, price: string): PerplexityModel => ({ id, minTier, price })

export const PERPLEXITY_MODELS: readonly PerplexityModel[] = [
  // Tier 0
  m('google/gemini-3.8-flash', 0, '입력 $0.75 / 출력 $3.75 (2026-12-31까지)'),
  m('google/gemini-3.7-flash', 0, '입력 $0.75 / 출력 $3.75 (2026-12-31까지)'),
  m('google/gemini-3.6-flash', 0, '입력 $1.50 / 출력 $7.50'),
  m('google/gemini-3.5-flash', 0, '입력 $1.50 / 출력 $9.00'),
  m('google/gemini-3.5-flash-lite', 0, '입력 $0.30 / 출력 $2.50'),
  m('xai/grok-4.7', 0, '입력 $2.00 / 출력 $6.00 (20만 토큰 이상 2배)'),
  m('xai/grok-4.6', 0, '입력 $2.00 / 출력 $6.00 (20만 토큰 이상 2배)'),
  m('xai/grok-4.5', 0, '입력 $2.00 / 출력 $6.00 (20만 토큰 이상 2배)'),
  m('perplexity/glm-5.3', 0, '입력 $1.40 / 출력 $4.40'),
  m('perplexity/glm-5.3-flash', 0, '입력 $0.15 / 출력 $0.50'),
  m('perplexity/deepseek-v4-pro-0813', 0, '입력 $1.32 / 출력 $3.96'),
  m('perplexity/kimi-k3', 0, '입력 $3.00 / 출력 $15.00'),
  // Tier 1
  m('anthropic/claude-sonnet-5-5', 1, '입력 $2.00 / 출력 $10.00'),
  m('anthropic/claude-sonnet-5', 1, '입력 $2.00 / 출력 $10.00'),
  m('anthropic/claude-haiku-5-5', 1, '입력 $0.10 / 출력 $0.50 (10만 토큰 초과 $0.50 / $2.50)'),
  m('anthropic/claude-opus-4-8', 1, '입력 $5.00 / 출력 $25.00'),
  m('anthropic/claude-opus-4-7', 1, '입력 $5.00 / 출력 $25.00'),
  m('anthropic/claude-opus-4-6', 1, '입력 $5.00 / 출력 $25.00'),
  m('anthropic/claude-opus-4-5', 1, '입력 $5.00 / 출력 $25.00'),
  m('anthropic/claude-sonnet-4-6', 1, '입력 $3.00 / 출력 $15.00'),
  m('anthropic/claude-sonnet-4-5', 1, '입력 $3.00 / 출력 $15.00'),
  m('anthropic/claude-haiku-4-5', 1, '입력 $1.00 / 출력 $5.00'),
  m('openai/gpt-6.2-astra', 1, '입력 $8.00 / 출력 $40.00 (27.2만 토큰 초과 $16 / $60)'),
  m('openai/gpt-6.2-sol', 1, '입력 $2.00 / 출력 $10.00 (27.2만 토큰 초과 $4 / $15)'),
  m('openai/gpt-6.1-sol', 1, '입력 $2.00 / 출력 $10.00 (27.2만 토큰 초과 $4 / $15)'),
  m('openai/gpt-6.1-terra', 1, '입력 $1.00 / 출력 $5.00 (27.2만 토큰 초과 $2 / $7.50)'),
  m('openai/gpt-6-astra', 1, '입력 $10.00 / 출력 $50.00 (27.2만 토큰 초과 $20 / $75)'),
  m('openai/gpt-6-sol', 1, '입력 $2.00 / 출력 $10.00 (27.2만 토큰 초과 $4 / $15)'),
  m('openai/gpt-6-luna', 1, '입력 $0.10 / 출력 $0.50 (27.2만 토큰 초과 $0.20 / $0.75)'),
  m('openai/gpt-5.6-sol', 1, '입력 $4.00 / 출력 $20.00 (27.2만 토큰 초과 $8 / $30)'),
  m('openai/gpt-5.6-terra', 1, '입력 $2.00 / 출력 $12.00 (27.2만 토큰 초과 $4 / $18)'),
  m('openai/gpt-5.6-luna', 1, '입력 $0.20 / 출력 $1.20 (27.2만 토큰 초과 $0.40 / $1.80)'),
  m('openai/gpt-5.5', 1, '입력 $5.00 / 출력 $30.00 (27.2만 토큰 초과 $10 / $45)'),
  m('openai/gpt-5.4', 1, '입력 $2.50 / 출력 $15.00 (27.2만 토큰 초과 $5 / $22.50)'),
  m('openai/gpt-5.4-mini', 1, '입력 $0.75 / 출력 $4.50'),
  m('openai/gpt-5.4-nano', 1, '입력 $0.20 / 출력 $1.25'),
  m('openai/gpt-5.3-codex', 1, '입력 $3.50 / 출력 $28.00'),
  m('openai/gpt-5.2', 1, '입력 $1.75 / 출력 $14.00'),
  m('openai/gpt-5.1', 1, '입력 $1.25 / 출력 $10.00'),
  m('openai/gpt-5', 1, '입력 $1.25 / 출력 $10.00'),
  m('openai/gpt-5-mini', 1, '입력 $0.25 / 출력 $2.00'),
  m('openai/gpt-5-nano', 1, '입력 $0.05 / 출력 $0.40'),
  m('google/gemini-4-neon', 1, '입력 $3.00 / 출력 $15.00'),
  m('google/gemini-4-hydrogen', 1, '입력 $1.50 / 출력 $7.50'),
  // Tier 2
  m('anthropic/claude-fable-5-2', 2, '입력 $8.00 / 출력 $40.00'),
  m('anthropic/claude-fable-5-1', 2, '입력 $10.00 / 출력 $50.00'),
  m('anthropic/claude-fable-5', 2, '입력 $10.00 / 출력 $50.00'),
  m('anthropic/claude-opus-5-5', 2, '입력 $4.00 / 출력 $20.00'),
  m('anthropic/claude-opus-5', 2, '입력 $5.00 / 출력 $25.00'),
]

/** 화면 묶음: Tier 0 / Tier 1 이상(Tier 2 이상이 필요한 모델은 이름 옆에 따로 표시). */
export const PERPLEXITY_TIER_GROUPS = [
  { key: 'tier0', label: 'Tier 0' },
  { key: 'tier1plus', label: 'Tier 1 이상' },
] as const

export const PERPLEXITY_ACCESS_NOTICE =
  '등급 표시는 Perplexity 공식 표의 「그 등급부터 부를 수 있음」 기준이며, 이 키로 실제 호출이 된다는 보장은 아닙니다. ' +
  '조직·프로젝트의 API 접근 설정이 모델을 막을 수 있으니, 거절되면 등급과 함께 Perplexity 프로젝트 설정도 확인해 주세요.'

export function findPerplexityModel(id: unknown): PerplexityModel | undefined {
  return typeof id === 'string' ? PERPLEXITY_MODELS.find((x) => x.id === id.trim()) : undefined
}

export function groupPerplexityModels() {
  return PERPLEXITY_TIER_GROUPS.map((g) => ({
    ...g,
    models: PERPLEXITY_MODELS.filter((x) => (g.key === 'tier0' ? x.minTier === 0 : x.minTier >= 1)),
  }))
}

export function perplexityModelLabel(model: PerplexityModel): string {
  return model.minTier >= 2 ? `${model.id} (Tier 2 이상 필요)` : model.id
}

export const PERPLEXITY_MODES = ['sonar', 'search', 'search_model'] as const
export type PerplexityMode = (typeof PERPLEXITY_MODES)[number]

export type PerplexityModelCheck =
  | { ok: true; model: string }
  | { ok: false; reason: 'missing' | 'prefix' | 'unsupported'; error: string }

export function validatePerplexityModel(value: unknown): PerplexityModelCheck {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!id) return { ok: false, reason: 'missing', error: 'Perplexity 모델을 선택해 주세요.' }
  if (!id.includes('/')) {
    const hint = PERPLEXITY_MODELS.find((x) => x.id.endsWith(`/${id}`))
    return {
      ok: false,
      reason: 'prefix',
      error: `모델 ID 앞에 제공사 이름이 필요합니다(예: ${hint ? hint.id : 'openai/gpt-6-luna'}). 설정에서 모델을 다시 선택해 주세요.`,
    }
  }
  if (!findPerplexityModel(id)) {
    return {
      ok: false,
      reason: 'unsupported',
      error: `지원 목록(${PERPLEXITY_MODELS_CHECKED} 기준)에 없는 모델입니다: ${id.slice(0, 80)}. 설정에서 모델을 다시 선택해 주세요.`,
    }
  }
  return { ok: true, model: id }
}

export type PerplexitySettingCheck =
  | { ok: true; mode: 'sonar' | 'search' }
  | { ok: true; mode: 'search_model'; model: string }
  | { ok: false; reason: 'mode' | 'missing' | 'prefix' | 'unsupported'; error: string }

/** 저장된 설정이 없으면(null·undefined) 지금의 Sonar. 저장된 값은 제공자 요청 전에 그대로 검사한다(조용한 대체 없음). */
export function validatePerplexitySetting(saved: unknown): PerplexitySettingCheck {
  if (saved === null || saved === undefined) return { ok: true, mode: 'sonar' }
  const mode = saved && typeof saved === 'object' ? (saved as { mode?: unknown }).mode : undefined
  if (mode === 'sonar' || mode === 'search') return { ok: true, mode }
  if (mode === 'search_model') {
    const check = validatePerplexityModel((saved as { model?: unknown }).model)
    return check.ok ? { ok: true, mode, model: check.model } : check
  }
  return { ok: false, reason: 'mode', error: 'Perplexity 검색 방식 설정을 알 수 없습니다. 설정에서 검색 방식을 다시 선택해 주세요.' }
}

// ---------- S2(2026-11-26, Master msg_af77ea257874): 방식별 비용 안내(순수 데이터) ----------
/** 첫 설정 화면에서 보여 주는 방식별 비용 안내(공식 가격표 2026-11-26). */
export const PERPLEXITY_MODE_INFO: Record<PerplexityMode, { label: string; cost: string }> = {
  sonar: { label: '기본 방식(Perplexity Agent API · fast)', cost: '회원 본인 Perplexity 키로 Agent API를 수집 1번에 1회 부릅니다(답변 길이 상한 2,000토큰, 자동 재시도 없음). 요금은 Perplexity 가격표(모델 토큰과 요청에서 쓰인 도구 사용량)를 따르며 예전 Sonar 방식과 다를 수 있습니다. 정리 단계는 회원 본인 정리 AI 키 요금입니다.' },
  search: {
    label: '검색만(Search API) + 본인 Claude 키로 정리',
    cost: 'Perplexity 검색 성공 1천 건당 $5(실패·429는 무과금) + 회원 본인 Claude 정리 요금(1회). 모델 등급 제한이 없습니다.',
  },
  search_model: {
    label: '검색 + 선택 모델로 화제 정리(Orchestrator)',
    cost: '검색 성공 1천 건당 $5 + 선택 모델의 토큰 요금(모델 옆 가격, 100만 토큰당) + 회원 본인 Claude 정리 요금(1회). 검색과 모델은 같은 Perplexity 크레딧에서 각각 차감됩니다.',
  },
}
