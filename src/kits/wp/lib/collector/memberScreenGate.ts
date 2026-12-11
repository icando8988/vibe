// 2026-11-26 (CC-BLOG-01, Master msg_0250056eceab · msg_b1eef0fe9d9c): 열려 있는 화면의 「주인 회원」을 추적한다.
// - first: 처음 확인된 회원 / keep: 같은 회원(토큰 갱신 등)·이미 처리한 로그아웃 — 화면·초안 유지
// - switch: 실제로 다른 회원 / logout: 알던 회원이 사라짐 — 화면 초기화
// - anonymous: 아직 아는 회원이 없고 로그인한 사용자도 없음 — 로그인 화면으로(이전 자료 표시 없음)
// 처음 getUser 조회는 beginInitial()로 시작 표를 받고, 결과가 오면 acceptInitial()로 대조한다.
// 그사이 인증 이벤트가 하나라도 왔으면 'stale' — 늦은 결과(회원·로그인 이동 모두)를 버리고 이벤트 쪽 결정을 따른다.
// 비동기 작업은 시작할 때 ticket()을 받아 두고, 끝났을 때 isCurrent(ticket)가 참일 때만 화면에 반영한다. 실행 시점 import 없음.

export type MemberAuthDecision = 'first' | 'keep' | 'switch' | 'logout' | 'anonymous'
export type MemberInitialDecision = MemberAuthDecision | 'stale'
export interface MemberTicket { gen: number; owner: string }
export interface MemberInitialToken { events: number }
export interface MemberPlan { reset: boolean; redirect: boolean; enter: string | null }

export function createMemberScreenGate() {
  let owner: string | null = null
  let displayed: string | null = null
  let generation = 0
  let events = 0
  let decided = false

  function decide(userId: string | null | undefined): MemberAuthDecision {
    const id = typeof userId === 'string' && userId ? userId : null
    if (!id) {
      if (owner === null) {
        if (decided) return 'keep'
        decided = true
        return 'anonymous'
      }
      owner = null
      generation += 1
      return 'logout'
    }
    decided = true
    if (owner === null) {
      owner = id
      generation += 1
      return 'first'
    }
    if (owner === id) return 'keep'
    owner = id
    generation += 1
    return 'switch'
  }

  return {
    owner: () => owner,
    /** 인증 상태 변경 이벤트(구독 콜백). 진행 중인 초기 조회 결과를 무효로 만든다. */
    onAuthChange(_event: string, userId: string | null | undefined): MemberAuthDecision {
      events += 1
      return decide(userId)
    },
    /** 처음 getUser 조회를 시작할 때 받는 표. */
    beginInitial(): MemberInitialToken {
      return { events }
    },
    /** 처음 getUser 결과. 시작 뒤 인증 이벤트가 있었으면 'stale'(결과·로그인 이동 모두 버림). */
    acceptInitial(token: MemberInitialToken, userId: string | null | undefined): MemberInitialDecision {
      if (token.events !== events) return 'stale'
      return decide(userId)
    },
    ticket(): MemberTicket | null {
      return owner ? { gen: generation, owner } : null
    },
    /** 화면에 실제로 그려진(그리기 시작한) 회원. 초기화하면 null. — Master msg_7c0e0a98edba */
    markDisplayed(id: string | null) {
      displayed = id
    },
    displayed: () => displayed,
    /**
     * 뒤로 미룬 인증 처리의 실행 계획. 초기화 책임은 로그인 이동 여부와 분리한다:
     * 화면에 그려진 회원이 지금 확인된 회원(또는 들어갈 회원)과 다르면 무조건 먼저 초기화.
     * 로그인 이동은 아직 아는 회원이 없을 때만, 진입은 최신 ticket일 때만 한다.
     */
    planAfterAuth(decision: MemberInitialDecision, userId: string | null | undefined, t: MemberTicket | null | undefined): MemberPlan {
      if (decision === 'keep' || decision === 'stale') return { reset: false, redirect: false, enter: null }
      if (decision === 'anonymous' || decision === 'logout') {
        return { reset: displayed !== null && displayed !== owner, redirect: owner === null, enter: null }
      }
      const id = typeof userId === 'string' && userId ? userId : null
      const latest = !!id && !!t && t.gen === generation && t.owner === owner && owner === id
      if (!latest) return { reset: displayed !== null && displayed !== owner, redirect: false, enter: null }
      return { reset: displayed !== null && displayed !== id, redirect: false, enter: id }
    },
    isCurrent(t: MemberTicket | null | undefined): boolean {
      return !!t && t.gen === generation && t.owner === owner
    },
  }
}

export type MemberScreenGate = ReturnType<typeof createMemberScreenGate>
