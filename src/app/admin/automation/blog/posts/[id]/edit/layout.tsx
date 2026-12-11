import { requireProgramAccess } from '@/app/admin/automation/blog/_utils/access'
import { KitLinkSlot } from '@/app/admin/publish/_source/kit-link-slot'

// 회원 전용 화면: 로그인 + ai-auto-blog 이용 권한을 서버에서 확인한다(2026-10-01 독립 배포 분리 때 추가 —
// 예전엔 루트 앱의 /blog 진입 화면이 대신 막아줬다). 두 줄은 권한 확인 결과가 캐시되지 않게 하는 필수 설정.
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// 공통 원문 띠(사이트 쪽): 권한 확인 뒤 키트 편집 화면 위에만 얹는다. 원문 연결을 못 읽으면 띠 없이 그대로.
export default async function PostEditLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  await requireProgramAccess()
  const { id } = await params
  return (
    <>
      <KitLinkSlot channel="naver_blog" kitPostId={id} />
      {children}
    </>
  )
}
