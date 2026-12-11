// 2026-11-26 (CC-BLOG-01, Master msg_e93e638ed8fa): 화면이 확인한 회원과 서버 인증 회원이 같은지 확인한다.
// 브라우저가 회원을 확인한 뒤 로그인 쿠키가 바뀌면, 서버가 새 회원의 키에 이전 화면의 설정을 쓸 수 있어 키 조회·외부 호출 전에 막는다.
// 식별자는 요청 머리글로만 받고(주소·본문 아님) 응답·로그에 남기지 않는다. 실행 시점 import 없음.

export const EXPECTED_MEMBER_HEADER = 'x-expected-member'
export const MEMBER_MISMATCH_MESSAGE = '로그인한 계정이 바뀌었습니다. 화면을 새로고침한 뒤 다시 시도해 주세요. 입력한 내용은 그대로 남아 있습니다.'

type HeaderSource = { headers?: { get(name: string): string | null } | null } | null | undefined

/**
 * required=true: 기대 회원이 없거나 다르면 막는다(비용이 달라지는 새 방식·새 경로).
 * required=false: 기대 회원을 보냈을 때만 비교한다(예전 화면의 Sonar 호출 호환).
 */
export function expectedMemberBlocked(request: HeaderSource, userId: string, required: boolean): boolean {
  let expected: string | null = null
  try {
    expected = request?.headers?.get(EXPECTED_MEMBER_HEADER) ?? null
  } catch {
    expected = null
  }
  const value = typeof expected === 'string' ? expected.trim() : ''
  if (!value) return required
  return value !== userId
}
