'use client'

// 2026-11-26 (CC-BLOG-01, Master msg_af77ea257874 · S2·S3·S4): 설정 화면 Perplexity 카드의 검색 방식·모델 선택.
// 고른 값은 이 브라우저에만 기억한다(DB 변경 없음). 저장 설정이 없으면 지금 Sonar 그대로.
// 모델 목록 확인은 회원이 버튼을 누를 때만 한 번(회원 본인 키). 거절돼도 원인을 단정하지 않고 검색만으로 계속할 길을 보여 준다.
import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/kits/wp/lib/supabase/client'
import { EXPECTED_MEMBER_HEADER } from '@/kits/wp/lib/collector/expectedMember'
import {
  PERPLEXITY_ACCESS_NOTICE,
  PERPLEXITY_MODE_INFO,
  PERPLEXITY_MODELS_CHECKED,
  PERPLEXITY_MODES,
  findPerplexityModel,
  groupPerplexityModels,
  perplexityModelLabel,
  validatePerplexitySetting,
  type PerplexityMode,
} from '@/kits/wp/lib/collector/perplexityModels'
import { PERPLEXITY_MODE_SUMMARY, visiblePerplexityGroups } from '@/kits/wp/lib/collector/perplexityModeSummary'
import { readSavedPerplexitySetting, savePerplexitySetting, type PerplexitySettingSaveResult } from '@/kits/wp/lib/collector/perplexitySetting'

type CheckState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; models: Set<string> }
  | { kind: 'error'; message: string }

export function PerplexityPreference({ userId }: { userId: string }) {
  const ownerRef = useRef<string | null>(null)
  const [activeMember, setActiveMember] = useState<string | null>(null)

  useEffect(() => {
    const auth = createClient().auth
    let live = true
    let sawEvent = false
    const update = (id: string | null) => {
      if (!live) return
      ownerRef.current = id
      setActiveMember(id)
    }
    const { data: { subscription } } = auth.onAuthStateChange((_event, session) => {
      sawEvent = true
      update(session?.user.id ?? null)
    })
    void auth.getUser().then(({ data }) => {
      if (!sawEvent) update(data.user?.id ?? null)
    }, () => {
      if (!sawEvent) update(null)
    })
    return () => {
      live = false
      ownerRef.current = null
      subscription.unsubscribe()
    }
  }, [userId])

  if (activeMember !== userId) return null
  return <PerplexityOptions key={userId} userId={userId} isCurrent={() => ownerRef.current === userId} />
}

function PerplexityOptions({ userId, isCurrent }: { userId: string; isCurrent: () => boolean }) {
  const [mode, setMode] = useState<PerplexityMode>('sonar')
  const [model, setModel] = useState('')
  const [savedError, setSavedError] = useState<string | null>(null)
  const [notice, setNotice] = useState<PerplexitySettingSaveResult | null>(null)
  const [check, setCheck] = useState<CheckState>({ kind: 'idle' })

  useEffect(() => {
    const saved = readSavedPerplexitySetting(userId)
    const result = validatePerplexitySetting(saved)
    /* eslint-disable react-hooks/set-state-in-effect -- 브라우저 저장값 초기 반영 */
    setMode('sonar')
    setModel('')
    setSavedError(null)
    setNotice(null)
    setCheck({ kind: 'idle' })
    if (result.ok) {
      setMode(result.mode)
      if (result.mode === 'search_model') setModel(result.model)
    } else {
      setSavedError(`${result.error} (저장된 값을 사용하지 않고 있습니다)`)
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [userId])

  function save(nextMode: PerplexityMode, nextModel: string) {
    if (!isCurrent()) return
    setMode(nextMode)
    setModel(nextModel)
    if (nextMode === 'search_model' && !nextModel) {
      setNotice(null)
      return // 모델을 고르기 전에는 저장하지 않는다(이전 저장값 유지).
    }
    const result = savePerplexitySetting(userId, nextMode === 'search_model' ? { mode: nextMode, model: nextModel } : { mode: nextMode })
    setNotice(result)
    if (result === 'saved') setSavedError(null)
  }

  async function checkModels() {
    if (!isCurrent()) return
    setCheck({ kind: 'loading' })
    try {
      const res = await fetch('/api/automation/wp/perplexity/models', { cache: 'no-store', headers: { [EXPECTED_MEMBER_HEADER]: userId } })
      const data = (await res.json().catch(() => ({}))) as { models?: unknown; error?: unknown }
      if (!isCurrent()) return
      if (!res.ok) {
        setCheck({ kind: 'error', message: typeof data.error === 'string' ? data.error : `모델 목록을 확인하지 못했습니다(${res.status}).` })
        return
      }
      const models = Array.isArray(data.models) ? data.models.filter((x): x is string => typeof x === 'string') : []
      setCheck({ kind: 'done', models: new Set(models) })
    } catch {
      if (!isCurrent()) return
      setCheck({ kind: 'error', message: '모델 목록을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.' })
    }
  }

  const listed = check.kind === 'done' ? check.models : null
  // 확인은 됐지만 이 프로그램 목록에서 고를 수 있는 모델이 0개여도 노란 안내와 「검색만으로 바꾸기」를 보여 준다(QA-SUBM-20261209-50 작은 점)
  const noUsable = listed !== null && listed.size > 0 && visiblePerplexityGroups(groupPerplexityModels(), listed, '').length === 0
  const emptyList = listed !== null && (listed.size === 0 || noUsable)
  const chosen = findPerplexityModel(model)
  const selectClass =
    'min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 focus:outline-none focus:border-blue-500'

  return (
    <div className="flex flex-col gap-2 pt-2 border-t border-neutral-100">
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-24 shrink-0 text-xs font-bold text-neutral-600">글감 검색 방식</span>
        <select value={mode} onChange={(e) => save(e.target.value as PerplexityMode, model)} className={selectClass}>
          {PERPLEXITY_MODES.map((m) => (
            <option key={m} value={m}>
              {PERPLEXITY_MODE_INFO[m].label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[11px] text-neutral-600">📘 {PERPLEXITY_MODE_SUMMARY[mode]}</p>
      <p className="text-[11px] text-neutral-600">💰 {PERPLEXITY_MODE_INFO[mode].cost}</p>

      {mode === 'search_model' && (
        <>
          <label className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs font-bold text-neutral-600">정리 모델</span>
            <select value={model} onChange={(e) => save('search_model', e.target.value)} className={selectClass}>
              <option value="">모델을 선택해 주세요</option>
              {visiblePerplexityGroups(groupPerplexityModels(), listed, model).map((g) => (
                <optgroup key={g.key} label={g.label}>
                  {g.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {perplexityModelLabel(m)} · {m.price}
                      {listed && listed.size > 0 ? (listed.has(m.id) ? '' : ' · 현재 선택 · 이 키 목록에 없음') : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {chosen && <p className="text-[11px] text-neutral-600">선택 모델 요금(100만 토큰당): {chosen.price}</p>}
          {chosen && listed && listed.size > 0 && !listed.has(chosen.id) && (
            <p className="text-[11px] font-semibold text-amber-700">
              ⚠️ 이 모델은 이 키의 모델 목록에 없습니다. 지금 등급으로는 부를 수 없을 가능성이 큽니다 — 다른 모델이나 검색만으로 바꾸는 것을 권합니다.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={checkModels}
              disabled={check.kind === 'loading'}
              className="text-xs font-semibold text-blue-700 px-2.5 py-1 rounded-md border border-blue-200 hover:bg-blue-50 disabled:opacity-50"
            >
              {check.kind === 'loading' ? '확인 중…' : '내 키로 사용 가능 모델 확인'}
            </button>
            {listed && listed.size > 0 && <span className="text-[11px] text-emerald-700">✓ 이 키의 등급으로 부를 수 있는 모델 {listed.size}개를 확인했습니다. 정리 모델 목록에는 그중 이 프로그램에서 고를 수 있는 모델만 보여 줍니다.</span>}
          </div>
          {(check.kind === 'error' || emptyList) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              <p className="font-semibold">{check.kind === 'error' ? check.message : noUsable ? '이 키로 확인된 모델 중 이 프로그램의 정리 모델 목록에서 고를 수 있는 모델이 없습니다.' : '이 키로 확인된 모델이 없습니다.'}</p>
              <p className="mt-1">
                원인은 단정할 수 없습니다(사용 등급·크레딧·조직 또는 프로젝트의 API 접근 설정 중 하나일 수 있습니다). Perplexity 설정을 확인하거나, 모델 없이 검색만으로 계속할 수 있습니다.
              </p>
              <button
                type="button"
                onClick={() => save('search', model)}
                className="mt-1.5 font-semibold text-blue-700 underline"
              >
                검색만으로 바꾸기
              </button>
            </div>
          )}
          <p className="text-[11px] text-neutral-500">
            ℹ️ {PERPLEXITY_ACCESS_NOTICE} 모델 목록 확인 자체의 요금은 공식 문서에 표시가 없습니다. (모델 표 기준일 {PERPLEXITY_MODELS_CHECKED})
          </p>
        </>
      )}

      {savedError && <p className="text-[11px] font-semibold text-rose-600">⚠️ {savedError}</p>}
      <p className="text-[11px] text-neutral-500">
        {notice === 'saved' && <span className="font-semibold text-emerald-700">✓ 저장했습니다. </span>}
        {notice === 'failed' && (
          <span className="font-semibold text-rose-600">⚠️ 이 브라우저에 저장하지 못했습니다(저장 차단·시크릿 창). 글감 수집은 지금 방식으로 동작합니다. </span>
        )}
        {notice === 'invalid' && <span className="font-semibold text-rose-600">⚠️ 설정을 저장하지 못했습니다. 다시 선택해 주세요. </span>}
        글감 수집 화면의 Perplexity 검색이 이 방식으로 동작합니다. 자동으로 다른 모델로 바꾸거나 다시 시도하지 않습니다.
      </p>
    </div>
  )
}
