// 화면 모양(확인 창·배너·알림)은 각 프로그램이 정하고, 문장만 같이 쓴다 — 네 프로그램이 같은 말로 안내하기 위함.
// 실행 시점 import 없음(화면·서버·시험 공용).

/** 머리말. 글을 만든 뒤라면 앞에 「글은 만들었지만 」을 붙여 쓴다. */
export const READ_FAIL_HEAD = '일부 참고 자료를 읽지 못했습니다.'

/** 읽지 못한 자료를 빼고 진행했다는 안내. */
export const READ_FAIL_SKIPPED = '읽지 못한 자료는 빼고, 읽은 자료만으로 썼습니다.'

/** 왜 못 읽는지(붙여넣기 칸이 없는 화면에서 쓴다). */
export const READ_FAIL_REASON = '로그인이 필요하거나 자동 읽기를 막아 둔 페이지일 수 있습니다.'

/** 「원문 붙여넣기」 칸이 있는 화면에서 쓰는 다음 행동 안내. */
export const READ_FAIL_PASTE_HINT = '읽지 못한 자료는 그 페이지의 본문을 복사해 「원문 붙여넣기」 칸에 넣으면 근거로 쓸 수 있습니다.'

/** 다시 만들 때 생기는 일(새 글·AI 요금)을 숨기지 않는다. */
export const READ_FAIL_REGEN_COST = '다시 만들면 새 글이 하나 더 생기며 AI 요금도 다시 듭니다.'

/** 읽지 못한 항목 목록 정리 — 문자열만, 앞뒤 공백 제거, 빈 값·같은 항목 제외. */
export function readFailList(items: unknown): string[] {
  if (!Array.isArray(items)) return []
  const out: string[] = []
  for (const item of items) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (text && !out.includes(text)) out.push(text)
  }
  return out
}
