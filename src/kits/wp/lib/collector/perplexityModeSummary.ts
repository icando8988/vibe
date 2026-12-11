// perplexityModels.ts는 다른 앱과 같이 쓰는 공용 사본이거나 앱 전용이어도 공용과 맞춰 두는 파일이라 고치지 않고, 이 앱 전용 파일에 둔다.
import type { PerplexityMode, PerplexityModel } from '@/kits/wp/lib/collector/perplexityModels'

/** 방식별 핵심 설명(한두 문장). 화면에서 방식 선택 바로 아래, 요금 줄 앞에 보인다. */
export const PERPLEXITY_MODE_SUMMARY: Record<PerplexityMode, string> = {
  sonar: 'Perplexity가 검색과 요약을 한 번에 해서 출처가 붙은 보고서를 돌려주고, 본인 Claude 키가 그 보고서를 글감 후보로 정리합니다. 설정할 것이 없어 가장 간단하지만, 어떤 기사를 근거로 삼았는지는 덜 드러납니다.',
  search: 'Perplexity로 최근 1주일 기사 10개(제목·날짜·주소·요약)만 찾고, 그 목록을 본인 Claude 키가 글감 후보로 정리합니다. 가장 싸고 근거 기사가 분명하며, 키 등급 제한이 없습니다.',
  search_model: '기사 10개를 찾은 뒤 아래에서 고른 모델이 그 기사만 근거로 화제를 정리하고, 본인 Claude 키가 글감 후보로 다듬습니다. 글감 품질이 가장 좋지만 호출이 많고, 모델에 따라 요금 차이와 키 등급 제한이 있습니다.',
}

/** 「내 키로 사용 가능 모델 확인」 뒤에는 그 키로 부를 수 있는 모델만 보여 준다.
 *  지금 고른 모델(keep)은 목록에 없어도 남긴다(선택이 말없이 사라지지 않게). 확인 전·빈 결과는 원래 목록 그대로. 빈 묶음은 숨긴다. */
export function visiblePerplexityGroups<G extends { models: readonly PerplexityModel[] }>(groups: readonly G[], listed: ReadonlySet<string> | null, keep: string): G[] {
  if (!listed || listed.size === 0) return [...groups]
  return groups.map((g) => ({ ...g, models: g.models.filter((m) => listed.has(m.id) || m.id === keep) })).filter((g) => g.models.length > 0)
}
