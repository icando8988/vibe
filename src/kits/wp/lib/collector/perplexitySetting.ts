// 같은 브라우저의 다른 회원이 유료 모델 선택을 이어받지 않게 회원 id별 키로만 읽고 쓴다. 회원 id가 없으면 읽지도 쓰지도 않는다.
import { validatePerplexitySetting } from './perplexityModels'

export const perplexitySettingKey = (userId: string) => `wp-blogger-auto:perplexity-setting:${userId}`

/** 저장된 값이 없으면 null(=지금 Sonar). 깨진 값은 그대로 돌려줘 검사에서 오류가 나게 한다. 저장소를 못 쓰면 null. */
export function readSavedPerplexitySetting(userId: string | null | undefined): unknown {
  if (!userId) return null
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(perplexitySettingKey(userId))
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

export type PerplexitySettingSaveResult = 'saved' | 'invalid' | 'failed'

export function savePerplexitySetting(userId: string | null | undefined, setting: unknown): PerplexitySettingSaveResult {
  if (!userId) return 'failed'
  const check = validatePerplexitySetting(setting)
  if (!check.ok) return 'invalid'
  const value = check.mode === 'search_model' ? { mode: check.mode, model: check.model } : { mode: check.mode }
  try {
    window.localStorage.setItem(perplexitySettingKey(userId), JSON.stringify(value))
    return 'saved'
  } catch {
    return 'failed'
  }
}
