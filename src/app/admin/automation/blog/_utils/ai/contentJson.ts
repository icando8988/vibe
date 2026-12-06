import 'server-only'
import { generateContentJson as requestContentJson, parseContentJson, type AiErrorCode } from '@/server/ai/content-json'
import { SecretToken } from '@/server/distribution/connections/crypto'
import { CONTENT_PROVIDER_LABELS, type ContentProvider } from './contentModels'

// 플랫폼별 JSON 글 생성 — 2026-12-04 공용 AI 모듈(src/server/ai/content-json.ts)로 교체(CC-BACKEND-01, 공용 바탕 후속).
// 원본과 같은 요청 규칙(온도 0.65, Claude max_tokens 12000, Gemini JSON 응답, Chat Completions 거절 시 Responses 한 번)을 공용 모듈이 지킨다.
// 바뀐 점: Gemini 키를 주소(?key=)가 아니라 x-goog-api-key 머리글로만 보낸다, 시간 제한·redirect 금지, 공급사 오류 원문은 화면에 싣지 않는다.
// 2026-12-06: 4xx 거절(rejected)만 키 모양을 가린 거절 이유 200자를 덧붙인다(공용 모듈 redactRejectDetail). 인증·한도·서버 오류는 그대로 원문 없음.
// 함수 모양(인자·반환·실패 시 Error)은 원본 그대로라 부르는 쪽은 바뀌지 않는다.

/** 본문 생성 한 번의 시간 제한. 자동 게시 경로 maxDuration 300초 안에서 이미지 생성 시간을 남긴다. */
export const CONTENT_JSON_TIMEOUT_MS = 180_000

const REASON: Record<AiErrorCode, string> = {
  timeout: '응답 시간이 초과됐습니다',
  network: '연결하지 못했습니다',
  rate_limited: '요청 한도를 넘었습니다. 잠시 뒤 다시 시도해 주세요',
  auth: 'API 키를 확인해 주세요',
  rejected: '요청이 거절됐습니다(모델·입력 확인)',
  http_5xx: '공급사 서버 오류입니다',
  bad_response: '응답 형식이 올바르지 않습니다',
  bad_model: '모델 이름이 올바르지 않습니다',
  truncated: '답이 길이 한도에서 끊겼습니다(생각이 길어짐). 다시 시도하거나 다른 모델을 골라 주세요',
}

export async function generateContentJson(params: {
  provider: ContentProvider
  apiKey: string
  model: string
  system: string
  user: string
}): Promise<Record<string, unknown>> {
  const { provider, apiKey, model, system, user } = params
  const label = CONTENT_PROVIDER_LABELS[provider]
  const result = await requestContentJson(
    { fetch: globalThis.fetch, timeoutMs: CONTENT_JSON_TIMEOUT_MS },
    { provider, apiKey: new SecretToken(apiKey), model, system, user, temperature: 0.65 },
  )
  if (!result.ok) {
    const status = result.httpStatus ? ` (${result.httpStatus})` : ''
    const detail = result.detail ? ` — 공급사 안내: ${result.detail}` : ''
    throw new Error(`${label} 글 생성 요청에 실패했습니다${status}: ${REASON[result.code]}.${detail}`)
  }
  const json = parseContentJson(result.text)
  if (!json) throw new Error(`${label}가 본문 결과를 JSON으로 반환하지 않았습니다.`)
  return json
}
