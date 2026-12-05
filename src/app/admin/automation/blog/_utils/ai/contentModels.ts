import { IS_STANDALONE } from '@/app/admin/automation/blog/_lib/deployment'
import {
  findContentModel,
  getContentModels,
  type ContentProvider,
} from '@/kits/shared/ai/content-models'
// 본문·이미지 생성 모델 목록 — 2026-12-04 사이트 공용 목록(src/kits/shared/ai/content-models.ts)을 그대로 쓴다(CC-BACKEND-01).
// 공용 목록은 이 키트 목록(2026-10-01 공급사 모델 목록 API로 확인)에 공급자 안 최신순만 더한 것이라 모델·이름·용도·대체표·이미지 모델이 같다.
// 블로그에 남긴 것: 기본 모델(2026-10-01 주인님 지시 — 처음 화면은 GPT-4.1, 독립 운영은 Gemini)과 이미지 장수 규칙.
export {
  CONTENT_MODEL_OPTIONS,
  CONTENT_PROVIDER_LABELS,
  CONTENT_PROVIDERS,
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODEL_OPTIONS,
  IMAGE_PROVIDER_LABEL,
  contentModelLabel,
  findContentModel,
  findImageModel,
  getContentModels,
  imageModelLabel,
  isContentProvider,
  resolveImageModel,
  type ContentModelOption,
  type ContentProvider,
  type ImageModelOption,
  type ModelEndpoint,
  type ModelLifecycle,
} from '@/kits/shared/ai/content-models'

/** 처음 화면을 열면 OpenAI GPT-4.1이 선택된다(2026-10-01 주인님 지시). 회원이 고른 값은 브라우저에 기억돼 다음에도 그대로 쓴다. */
// 독립 운영(수강생 설치 키트)은 Gemini 키 하나로 글과 이미지를 모두 만들 수 있게 Gemini를 기본으로 한다(2026-10-30).
export const DEFAULT_CONTENT_PROVIDER: ContentProvider = IS_STANDALONE ? 'gemini' : 'openai'

/** 플랫폼을 바꾸면 그 플랫폼의 이 모델로 즉시 바뀐다(Preview 모델은 기본값으로 쓰지 않는다).
 *  Gemini는 2026-12-05 주인님 결정으로 gemini-4-hydrogen(공용·카드뉴스와 같음, 3.5 Flash는 API가 3.6으로 넘기는 모델). 저장된 선택은 그대로. */
const DEFAULT_MODEL_BY_PROVIDER: Record<ContentProvider, string> = {
  openai: 'gpt-4.1',
  anthropic: 'claude-haiku-4-5-20251001',
  gemini: 'gemini-4-hydrogen',
}

export function getDefaultContentModel(provider: ContentProvider) {
  return DEFAULT_MODEL_BY_PROVIDER[provider]
}

/** 옛 이름(종료·자동 연결 모델)은 공용 대체표로 바꾸고, 그 플랫폼 목록에 없으면 블로그 기본 모델. */
export function resolveContentModel(provider: ContentProvider, value: unknown): string {
  const found = findContentModel(value)
  return found && getContentModels(provider).some((model) => model.value === found.value) ? found.value : getDefaultContentModel(provider)
}

// 글 이미지 장수(2026-10-01 주인님 지시): 1번은 글 전체를 대표하는 제목용 이미지, 나머지는 문단 4개를 나눠 맡는다
// (앞 문단에만 몰리지 않게 — utils/news/generator.ts groupParagraphs).
export const MIN_IMAGE_COUNT = 1
export const MAX_IMAGE_COUNT = 5
export const DEFAULT_IMAGE_COUNT = 3
export const IMAGE_COUNT_OPTIONS = [
  { value: 1, label: '1장 · 제목용(전체 내용 대표)' },
  { value: 2, label: '2장 · 제목용 + 본문 전체(문단 1~4) 1장' },
  { value: 3, label: '3장 · 제목용 + 문단 1~2 / 문단 3~4 (기본)' },
  { value: 4, label: '4장 · 제목용 + 문단 1~2 / 문단 3 / 문단 4' },
  { value: 5, label: '5장 · 제목용 + 문단 1 / 2 / 3 / 4 (문단마다 1장)' },
] as const

export function resolveImageCount(value: unknown): number {
  const n = Math.round(Number(value))
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_IMAGE_COUNT, Math.max(MIN_IMAGE_COUNT, n)) : DEFAULT_IMAGE_COUNT
}
