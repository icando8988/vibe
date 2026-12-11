// 2026-11-26 (CC-BLOG-01, Master msg_92b26dfd6c81 BLOG-PPLX-TIER-A): Perplexity 글감 수집 실패를 안전하게 나눈다.
// 근거(공식 문서): Orchestrator는 사용 등급이 부족하면 HTTP 402와 "requires usage tier N or higher, and your organization is on tier M"
// 문장을 돌려준다. 잔액 부족 402의 형식은 문서에 없으므로 「usage tier」가 명시된 402만 등급 문제로 보고 나머지 402는 잔액으로 안내한다.
// 응답 원문·키는 화면 문구와 로그에 넣지 않는다(숫자로 확인된 등급만 문구에 쓴다). 실행 시점 import 없음.

export type PerplexityErrorCode = 'auth' | 'balance' | 'tier' | 'tier_or_balance' | 'forbidden' | 'rate_limit' | 'model' | 'setting' | 'upstream'
/** sonar = 지금 Sonar 글감 검색·Search API, orchestrator = 선택 모델 호출·모델 목록(공식 FAQ: 402는 등급 부족으로만 설명, 잔액 형식은 문서에 없음). */
export type PerplexityErrorContext = 'sonar' | 'orchestrator'
export interface PerplexityErrorInfo { code: PerplexityErrorCode; status: number; requiredTier?: number; currentTier?: number }

// 필요 등급 숫자가 명시된 거부 문장만 등급 문제로 본다(잔액 안내에 「tier」 단어만 있으면 잔액). Master msg_45e63faeeb37
const TIER_RE = /requires\s+usage\s+tier\s*(\d+)/i
const CURRENT_TIER_RE = /(?:organization|org|account)\s+is\s+on\s+tier\s*(\d+)/i

function errorFields(bodyText: string): { type: string; code: string } {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { type?: unknown; code?: unknown } }
    return { type: String(parsed?.error?.type ?? ''), code: String(parsed?.error?.code ?? '') }
  } catch {
    return { type: '', code: '' }
  }
}

export function classifyPerplexityError(status: number, bodyText: string, context: PerplexityErrorContext = 'sonar'): PerplexityErrorInfo {
  const text = typeof bodyText === 'string' ? bodyText : ''
  const { type, code } = errorFields(text)
  if (status === 401 || type === 'invalid_api_key') return { code: 'auth', status }
  if (status === 402) {
    const tier = TIER_RE.exec(text)
    if (tier) {
      const current = CURRENT_TIER_RE.exec(text)
      return { code: 'tier', status, requiredTier: Number(tier[1]), currentTier: current ? Number(current[1]) : undefined }
    }
    // Orchestrator 경로의 이유 없는 402는 등급·잔액 중 무엇인지 단정하지 않는다(Master msg_af77ea257874).
    return { code: context === 'orchestrator' ? 'tier_or_balance' : 'balance', status }
  }
  if (status === 403) return { code: 'forbidden', status }
  if (status === 429) return { code: 'rate_limit', status }
  // 없는 모델: /responses는 code model_not_found, Chat Completions는 「Invalid model …」 문장만 있다(공식 FAQ).
  if (status === 404 && (code === 'model_not_found' || /invalid model/i.test(text))) return { code: 'model', status }
  return { code: 'upstream', status }
}

export function perplexityErrorMessage(info: PerplexityErrorInfo): string {
  switch (info.code) {
    case 'auth':
      return 'Perplexity API 키 인증에 실패했습니다(401). 설정에서 Perplexity 키를 확인하거나 다시 발급해 등록해 주세요.'
    case 'balance':
      return 'Perplexity 결제 잔액이 부족해 요청이 거절되었습니다(402). Perplexity API 설정에서 크레딧·결제 상태를 확인해 주세요.'
    case 'tier': {
      const parts = [
        info.requiredTier !== undefined ? `필요 Tier ${info.requiredTier}` : '',
        info.currentTier !== undefined ? `현재 Tier ${info.currentTier}` : '',
      ].filter(Boolean)
      const detail = parts.length ? `, ${parts.join(' · ')}` : ''
      return `현재 Perplexity 사용 등급에서는 이 요청을 쓸 수 없습니다(402${detail}). Perplexity 사용 등급을 확인해 주세요.`
    }
    case 'tier_or_balance':
      return '이 모델 요청이 거절되었습니다(402). Perplexity가 이유를 밝히지 않았으며, 사용 등급이 이 모델의 최소 등급보다 낮거나 크레딧 잔액이 부족한 경우일 수 있습니다. Perplexity 사용 등급·결제 상태를 확인하거나 설정에서 다른 모델 또는 검색만으로 바꿔 주세요.'
    case 'setting':
      return 'Perplexity 검색 방식 설정을 확인해 주세요.'
    case 'forbidden':
      return 'Perplexity가 이 키의 요청을 허용하지 않았습니다(403). 사용 등급과 별개로, 키가 속한 조직·프로젝트의 API 사용 권한·접근 설정이 막고 있을 수 있습니다. Perplexity 프로젝트 설정을 확인해 주세요.'
    case 'rate_limit':
      return 'Perplexity 호출 한도를 넘었습니다(429). 잠시 뒤 다시 시도해 주세요.'
    case 'model':
      return 'Perplexity가 요청한 검색 모델을 찾지 못했습니다(404). 잠시 뒤 다시 시도해 주세요.'
    default:
      return `Perplexity 검색이 실패했습니다(${info.status}). 잠시 뒤 다시 시도해 주세요.`
  }
}

/** 이 프로그램이 화면에 돌려줄 HTTP 상태(제공자 상태를 그대로 노출하지 않고 의미별로 고정). */
export function perplexityHttpStatus(code: PerplexityErrorCode): number {
  switch (code) {
    case 'auth': return 401
    case 'balance':
    case 'tier':
    case 'tier_or_balance': return 402
    case 'setting': return 400
    case 'forbidden': return 403
    case 'rate_limit': return 429
    default: return 502
  }
}

export class PerplexityRequestError extends Error {
  readonly status: number
  readonly code: PerplexityErrorCode
  readonly requiredTier?: number
  readonly currentTier?: number
  constructor(status: number, bodyText: string, context: PerplexityErrorContext = 'sonar') {
    const info = classifyPerplexityError(status, bodyText, context)
    super(perplexityErrorMessage(info))
    this.name = 'PerplexityRequestError'
    this.status = status
    this.code = info.code
    this.requiredTier = info.requiredTier
    this.currentTier = info.currentTier
  }
}

/** 모듈을 따로 불러온 경우에도 판별되도록 이름·코드로 확인한다. */
export function isPerplexityRequestError(err: unknown): err is PerplexityRequestError {
  return !!err && typeof err === 'object' && (err as { name?: unknown }).name === 'PerplexityRequestError' && typeof (err as { code?: unknown }).code === 'string'
}

/** 저장된 검색 방식·모델 설정이 잘못됐을 때 — 제공자 요청 전에 던진다(조용한 대체 없음). */
export function perplexitySettingError(message: string): PerplexityRequestError {
  const err = new PerplexityRequestError(400, '')
  err.message = message
  ;(err as { code: PerplexityErrorCode }).code = 'setting'
  return err
}
