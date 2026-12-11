// 2026-11-26 (CC-BLOG-01, BLOG-PPLX-NAVER-MANUAL): 글감 수집 화면 → 설정 → 돌아오기 왕복 동안만 입력 초안을 보관한다.
// 탭 저장소(sessionStorage, 이 탭·이 앱 주소에만)에 회원별 키로 두고, 같은 회원이 돌아오면 한 번 복원한 뒤 지운다.
// 다른 회원이 화면을 열면 모든 초안을 지우고, 30분이 지난 것·형식이 다른 것은 버린다. 정상 수집 뒤에는 지운다.
// 저장소를 쓸 수 없으면 조용히 건너뛴다(화면은 그대로 동작). 자동 재실행은 하지 않는다(호출하는 화면 몫).

export type CollectDraftMethod = 'perplexity'
export interface CollectDraft { method: CollectDraftMethod; topic: string; category: string }
export interface DraftStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const DRAFT_PREFIX = 'wba.perplexityDraft.'
export const DRAFT_TTL_MS = 30 * 60 * 1000
export const TOPIC_MAX = 500


export const draftKey = (userId: string) => `${DRAFT_PREFIX}${userId}`

export function saveCollectDraft(storage: DraftStorage | null | undefined, userId: string, draft: CollectDraft, now: number): void {
  if (!storage || !userId) return
  try {
    storage.setItem(draftKey(userId), JSON.stringify({
      v: 1, userId, savedAt: now, method: draft.method,
      topic: String(draft.topic ?? '').slice(0, TOPIC_MAX), category: String(draft.category ?? ''),
    }))
  } catch { /* 저장 불가 — 건너뜀 */ }
}

export function clearCollectDraft(storage: DraftStorage | null | undefined): void {
  if (!storage) return
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k && k.startsWith(DRAFT_PREFIX)) keys.push(k)
    }
    for (const k of keys) storage.removeItem(k)
  } catch { /* 건너뜀 */ }
}

/** 이 회원의 초안을 한 번만 꺼낸다. 꺼낸 뒤에는 모든 초안(다른 회원 것 포함)을 지운다. */
export function takeCollectDraft(storage: DraftStorage | null | undefined, userId: string, now: number): CollectDraft | null {
  if (!storage || !userId) return null
  let raw: string | null = null
  try { raw = storage.getItem(draftKey(userId)) } catch { return null }
  clearCollectDraft(storage)
  if (!raw) return null
  try {
    const d = JSON.parse(raw) as Record<string, unknown>
    const savedAt = Number(d.savedAt)
    if (d.v !== 1 || d.userId !== userId || !Number.isFinite(savedAt) || now - savedAt < 0 || now - savedAt > DRAFT_TTL_MS) return null
    if (d.method !== 'perplexity') return null
    if (typeof d.topic !== 'string' || typeof d.category !== 'string') return null
    return { method: d.method, topic: d.topic.slice(0, TOPIC_MAX), category: d.category }
  } catch {
    return null
  }
}
